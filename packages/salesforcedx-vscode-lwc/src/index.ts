/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import {
  buildAllServicesLayer,
  closeExtensionScope,
  ExtensionProviderService,
  getExtensionScope,
  getMessageFromError
} from '@salesforce/effect-ext-utils';
import {
  isLWC,
  LIGHTNING_SETTINGS_SECTION,
  LWC_SERVER_READY_NOTIFICATION,
  type WorkspaceType
} from '@salesforce/salesforcedx-lightning-lsp-common';
import { detectWorkspaceType } from '@salesforce/salesforcedx-lightning-lsp-common/detectWorkspaceTypeVscode';
import { registerWorkspaceReadFileHandler } from '@salesforce/salesforcedx-lightning-lsp-common/workspaceReadFileHandler';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';

import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { type ExtensionContext, workspace } from 'vscode';
import type { BaseLanguageClient } from 'vscode-languageclient';
import { URI, Utils } from 'vscode-uri';
import { channelAdapter } from './channel';
import { createLwcCommand } from './commands/createLwc';
import { renameLwcCommand } from './commands/renameLwc';
import { log } from './constants';
import { createLanguageClient } from './languageClient';
import LwcLspStatusBarItem from './lwcLspStatusBarItem';
import { nls } from './messages';
import { activateMetaSupport } from './metasupport/metaSupport';
import { setAllServicesLayer } from './services/extensionProvider';
import { getRuntime } from './services/runtime';
import { startLwcFileWatcher } from './util/lwcFileWatcher';

class LwcLanguageServerError extends Schema.TaggedError<LwcLanguageServerError>()('LwcLanguageServerError', {
  message: Schema.String
}) {}

// Module-level state to allow the sfdx-project.json watcher to restart the client
let languageClient: BaseLanguageClient | undefined;
let extensionUri: URI;
let initializationOptions: { workspaceType: WorkspaceType; sfdxTypingsDir: string };

/**
 * Wraps createLanguageClient as an Effect to avoid duplicated try-catch blocks.
 * Returns Either the language client or a LwcLanguageServerError.
 */
const createLanguageClientEffect = (
  extUri: URI,
  initOptions: { workspaceType: WorkspaceType; sfdxTypingsDir: string },
  packageDirectoryUris?: URI[]
) =>
  Effect.tryPromise({
    try: () => createLanguageClient(extUri, initOptions, packageDirectoryUris),
    catch: e => new LwcLanguageServerError({ message: getMessageFromError(e) })
  });

export const activate = async (extensionContext: ExtensionContext) => {
  // Initialize services layer first so ChannelService and other services are available throughout activation.
  setAllServicesLayer(buildAllServicesLayer(extensionContext, nls.localize('channel_name')));
  const extensionScope = Effect.runSync(getExtensionScope());
  await getRuntime().runPromise(Scope.provide(extensionScope)(activateEffect(extensionContext)));
};

export const activateEffect: (
  extensionContext: ExtensionContext
) => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | LwcLanguageServerError
  | Declarationsalesforcevscodeservicesv2.SettingsError,
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | Declarationsalesforcevscodeservicesv2.FileChangePubSub
  | Declarationsalesforcevscodeservicesv2.FsService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.SettingsService
  | Declarationsalesforcevscodeservicesv2.ExtensionContextService
  | Declarationsalesforcevscodeservicesv2.ErrorHandlerService
  | ExtensionProviderService
> = Effect.fn('activation:salesforcedx-vscode-lwc')(function* (extensionContext: ExtensionContext) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channelSvc = yield* api.v2.services.ChannelService;

  yield* channelSvc.appendToChannel(nls.localize('lwc_extension_activating'));

  // Run our auto detection routine before we activate
  // If activationMode is off, don't startup no matter what
  if ((yield* getActivationMode()) === 'off') {
    yield* channelSvc.appendToChannel(nls.localize('lwc_activation_mode_off'));
    return;
  }

  // if we have no workspace folders, exit
  if (!workspace.workspaceFolders || workspace.workspaceFolders.length === 0) {
    yield* channelSvc.appendToChannel(nls.localize('lwc_no_workspace_folders'));
    return;
  }

  // Pass the workspace folder URIs to the language server

  // Path-based detection (Node fs paths) can return UNKNOWN for virtual workspaces; confirm via ProjectService.
  const detected = yield* detectWorkspaceType(
    // In web mode, fsPath might be undefined for non-file:// URIs
    workspace.workspaceFolders.map(folder => folder.uri.fsPath ?? folder.uri.path).filter(Boolean)
  );
  const isSalesforceProject =
    detected === 'UNKNOWN'
      ? yield* api.v2.services.ProjectService.use(service => service.isSalesforceProject()).pipe(
          Effect.orElseSucceed(() => false)
        )
      : false;
  const workspaceType: WorkspaceType = detected !== 'UNKNOWN' ? detected : isSalesforceProject ? 'SFDX' : detected;

  // Check if we have a valid project structure
  if ((yield* getActivationMode()) === 'autodetect' && !isLWC(workspaceType)) {
    // If activationMode === autodetect and we don't have a valid workspace type, exit
    yield* channelSvc.appendToChannel(nls.localize('lwc_autodetect_no_project', workspaceType));
    return;
  }

  // Start the LWC Language Server
  const sfdxTypingsDir = Utils.joinPath(
    URI.from(extensionContext.extensionUri),
    'resources',
    'sfdx',
    'typings'
  ).toString();

  // Get package directories from sfdx-project.json to scope file watchers (performance optimization)
  const packageDirectoryUris = yield* api.v2.services.ProjectService.use(service => service.getSfProject()).pipe(
    Effect.flatMap(project =>
      Effect.forEach(project.getPackageDirectories(), dir =>
        api.v2.services.FsService.use(service => service.toUri(dir.fullPath))
      )
    ),
    Effect.orElseSucceed(() => undefined)
  );

  // Store initialization options for restart
  extensionUri = extensionContext.extensionUri;
  initializationOptions = { workspaceType, sfdxTypingsDir };

  const client = yield* createLanguageClientEffect(extensionUri, initializationOptions, packageDirectoryUris).pipe(
    Effect.tapError(error =>
      channelSvc.appendToChannel(nls.localize('lwc_language_server_start_failed', getMessageFromError(error)))
    )
  );

  // Store client reference for restart capability
  languageClient = client;

  // Create language status item to show indexing progress
  const statusBarItem = new LwcLspStatusBarItem();
  extensionContext.subscriptions.push(statusBarItem);

  // Listen for server ready notification to update status
  client.onNotification(LWC_SERVER_READY_NOTIFICATION, () => {
    statusBarItem.ready();
    // Web E2E: language status is not always exposed in the status bar; tests wait on this log line.
    getRuntime().runFork(channelSvc.appendToChannel(nls.localize('lwc_language_server_indexing_complete')));
  });

  yield* channelSvc.appendToChannel(nls.localize('lwc_language_server_starting'));
  // Register workspace read file handler before start so the server can read files (e.g. sfdx-project.json) during initialize
  const fsService = yield* api.v2.services.FsService;
  registerWorkspaceReadFileHandler(client, { fsService, runPromise: getRuntime().runPromise }, channelAdapter);

  yield* Effect.tryPromise({
    try: () => client.start(),
    catch: e => new LwcLanguageServerError({ message: getMessageFromError(e) })
  }).pipe(
    Effect.tapError(startError =>
      channelSvc.appendToChannel(
        nls.localize('lwc_language_server_client_start_failed', getMessageFromError(startError))
      )
    )
  );

  extensionContext.subscriptions.push(client);
  yield* channelSvc.appendToChannel(nls.localize('lwc_language_server_started'));
  yield* channelSvc.appendToChannel(nls.localize('lwc_language_server_output_channel_hint'));

  const registerCommand = api.v2.services.registerCommandWithRuntime(getRuntime());
  yield* registerCommand('sf.metadata.lightning.generate.lwc', (outputDirParam?: URI) =>
    createLwcCommand(outputDirParam)
  );
  yield* registerCommand('sf.lightning.lwc.rename', renameLwcCommand);
  yield* registerCommand('sf.internal.lightning.generate.lwc', (sourceUri?: URI) =>
    createLwcCommand(sourceUri, { internal: true })
  );
  const extensionScope = yield* getExtensionScope();
  yield* Effect.forkIn(startLwcFileWatcher(), extensionScope);
  // Watch sfdx-project.json for changes and restart the client to pick up new packageDirectories
  yield* Effect.forkIn(watchSfProjectForLwcClient(), extensionScope);
  // Creates resources for js-meta.xml to work
  yield* activateMetaSupport(extensionContext.extensionUri);

  // Activate Test support (skip in web mode - test execution requires Node.js/terminal)
  if (process.env.ESBUILD_PLATFORM !== 'web') {
    yield* Effect.tryPromise(() => import('./testSupport/index.js')).pipe(
      // Lazy load test support to avoid bundling jest-editor-support in web mode
      Effect.tap(testSupport =>
        testSupport.shouldActivateLwcTestSupport(workspaceType)
          ? Effect.sync(() => testSupport.activateLwcTestSupport(extensionContext, workspaceType))
          : Effect.void
      ),
      Effect.catch(e => channelSvc.appendToChannel(nls.localize('lwc_test_support_load_failed', String(e))))
    );
  }

  yield* channelSvc.appendToChannel(nls.localize('lwc_extension_activation_complete'));
});

/**
 * Watches sfdx-project.json for changes and restarts the LWC language client to pick up
 * new or modified packageDirectories. This ensures file watchers remain scoped to the
 * current package directories even when they change mid-session.
 */
const watchSfProjectForLwcClient = Effect.fn('watchSfProjectForLwcClient')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const projectService = yield* api.v2.services.ProjectService;
  const channelSvc = yield* api.v2.services.ChannelService;
  const fsService = yield* api.v2.services.FsService;

  yield* projectService.projectConfigChanges.pipe(
    Stream.filter(() => !!languageClient),
    Stream.debounce(Duration.millis(500)),
    Stream.runForEach(() =>
      Effect.gen(function* () {
        yield* channelSvc.appendToChannel(nls.localize('lwc_restarting_language_server'));

        // Fetch updated package directories
        const packageDirectoryUris: URI[] | undefined = yield* projectService.getSfProject().pipe(
          Effect.flatMap(project =>
            Effect.forEach(project.getPackageDirectories(), dir =>
              api.v2.services.FsService.use(service => service.toUri(dir.fullPath))
            )
          ),
          Effect.orElseSucceed(() => undefined)
        );

        // Stop the current client
        yield* Effect.tryPromise({
          try: () => languageClient!.stop(),
          catch: e => new LwcLanguageServerError({ message: getMessageFromError(e) })
        });

        // Create and start a new client with updated package directories
        const newClient = yield* createLanguageClientEffect(extensionUri, initializationOptions, packageDirectoryUris);

        // Register workspace read file handler before start
        registerWorkspaceReadFileHandler(newClient, { fsService, runPromise: getRuntime().runPromise }, channelAdapter);

        yield* Effect.tryPromise({
          try: () => newClient.start(),
          catch: e => new LwcLanguageServerError({ message: getMessageFromError(e) })
        });

        // Update the module-level reference
        languageClient = newClient;

        yield* channelSvc.appendToChannel(nls.localize('lwc_language_server_restarted'));
      }).pipe(
        Effect.catch(error =>
          channelSvc.appendToChannel(nls.localize('lwc_language_server_restart_failed', getMessageFromError(error)))
        )
      )
    )
  );
});

export const deactivate = async (): Promise<void> => {
  log('Lightning Web Components Extension Deactivated');
  Effect.runSync(closeExtensionScope());
  await getRuntime().runPromise(Effect.void.pipe(Effect.withSpan('extensionDeactivated')));
  await getRuntime().dispose();
};

const getActivationMode = Effect.fn('lwc:getActivationMode')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  return yield* (yield* api.v2.services.SettingsService).getValueOrElse(
    LIGHTNING_SETTINGS_SECTION,
    'activationMode',
    'autodetect'
  );
});
