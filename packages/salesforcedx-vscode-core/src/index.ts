/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  buildAllServicesLayer,
  closeExtensionScope,
  ExtensionProviderService,
  getServicesApi
} from '@salesforce/effect-ext-utils';
import { path } from '@salesforce/effect-ext-utils/path';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { isError, isString } from 'effect/Predicate';
import * as os from 'node:os';
import * as vscode from 'vscode';
import { ChannelService } from './commands/channelService';
import { configListCommand } from './commands/configList';
import { initSObjectDefinitions } from './commands/refreshSObjects';

import { CommandEventDispatcher } from './commands/util/commandEventDispatcher';
import { ENABLE_SOBJECT_REFRESH_ON_STARTUP, SFDX_CORE_EXTENSION_NAME } from './constants';
import { workspaceContextUtils } from './context';
import { WorkspaceContext } from './context/workspaceContext';
import { nls } from './messages';
import { MetadataHoverProvider } from './metadataSupport/metadataHoverProvider';
import { initializeMetadataSupport } from './metadataSupport/metadataXmlSupport';
import { buildCoreServicesLayer, setAllServicesLayer } from './services/extensionProvider';
import { getRuntime } from './services/runtime';
import { TelemetryService } from './services/telemetry/telemetryService';
import { registerGetTelemetryServiceCommand } from './services/telemetry/telemetryServiceProvider';
import { getEnableAllExceptionCatcher } from './settings/salesforceCoreSettings';
import { showTelemetryMessage, telemetryService } from './telemetry';
import { ensureCurrentWorkingDirIsProjectPath } from './util/workingDirectory';

/** Customer-facing commands */
const registerCommands = (_extensionContext: vscode.ExtensionContext): vscode.Disposable =>
  vscode.Disposable.from(registerGetTelemetryServiceCommand());

export const activate = async (extensionContext: vscode.ExtensionContext): Promise<SalesforceVSCodeCoreApi> => {
  // Initialize services layer first so getRuntime() can use it.
  setAllServicesLayer(
    buildAllServicesLayer(extensionContext, nls.localize('channel_name')).pipe(buildCoreServicesLayer)
  );

  await getRuntime().runPromise(activateEffect(extensionContext));

  const api: SalesforceVSCodeCoreApi = {
    workspaceContextUtils,
    services: {
      ChannelService,
      TelemetryService,
      WorkspaceContext,
      CommandEventDispatcher
    }
  };

  return api;
};

export const activateEffect = Effect.fn('activation:salesforcedx-vscode-core')(function* (
  extensionContext: vscode.ExtensionContext
) {
  yield* ensureCurrentWorkingDirIsProjectPath();

  // Lifecycle is owned by services (ChannelDisposalLayer); core only borrows the channel.
  const servicesApi = yield* getServicesApi;

  yield* Effect.promise(() => telemetryService.initializeService(extensionContext));
  void showTelemetryMessage(extensionContext);

  // Set internal dev context
  const internalDev = yield* servicesApi.v2.services.SettingsService.use(service => service.getInternalDev());
  yield* Effect.promise(() => vscode.commands.executeCommand('setContext', 'sf:internal_dev', internalDev));
  yield* Effect.promise(() => WorkspaceContext.getInstance().initialize(extensionContext));

  if (internalDev) {
    yield* Effect.log('SF CLI Extension Activated (internal dev mode)');
    return;
  }

  const registerCommand = servicesApi.v2.services.registerCommandWithRuntime(getRuntime());

  // Context — ProjectService.isSalesforceProject() sets sf:project_opened as a side effect
  const salesforceProjectOpened = yield* servicesApi.v2.services.ProjectService.use(service =>
    service.isSalesforceProject()
  );

  yield* registerCommand('sf.config.list', () => configListCommand());

  extensionContext.subscriptions.push(registerCommands(extensionContext), CommandEventDispatcher.getInstance());

  if (salesforceProjectOpened) {
    yield* initializeProject();
  }

  if (
    vscode.extensions.getExtension('salesforce.salesforcedx-vscode-metadata') &&
    salesforceProjectOpened &&
    vscode.workspace.workspaceFolders &&
    vscode.workspace.workspaceFolders.length > 0
  ) {
    // Refresh SObject definitions only for an open Salesforce project
    // when faux classes are missing (metadata extension registers the command).
    const sobjectRefreshStartup = yield* servicesApi.v2.services.SettingsService.use(service =>
      service.getValueOrElse(SFDX_CORE_EXTENSION_NAME, ENABLE_SOBJECT_REFRESH_ON_STARTUP, false)
    );
    yield* initSObjectDefinitions(vscode.workspace.workspaceFolders![0].uri.fsPath, sobjectRefreshStartup);
  }

  yield* Effect.log('SF CLI Extension Activated');
  handleTheUnhandled();
});

const initializeProject = Effect.fn('initializeProject')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const extensionContext = yield* (yield* api.v2.services.ExtensionContextService).getContext;
  const metadataHoverProvider = new MetadataHoverProvider();

  yield* Effect.all([initializeMetadataSupport(), Effect.promise(() => metadataHoverProvider.initialize())], {
    concurrency: 'unbounded'
  });

  yield* Effect.sync(() => {
    extensionContext.subscriptions.push(
      vscode.languages.registerHoverProvider({ scheme: 'file', language: 'xml' }, metadataHoverProvider)
    );
  });
});

export const deactivate = async (): Promise<void> => {
  Console.log('SF CLI Extension Deactivated').pipe(Effect.runSync);

  WorkspaceContext.disposeInstance();
  await getRuntime().runPromise(
    Effect.void.pipe(
      Effect.withSpan('deactivationEvent', {
        attributes: { extensionName: 'salesforcedx-vscode-core' },
        root: true
      })
    )
  );
  await getRuntime().runPromise(closeExtensionScope());
  await getRuntime().dispose();

  telemetryService.dispose();
};

const handleTheUnhandled = (): void => {
  process.on('unhandledRejection', (reason: Error, promise: Promise<any>) => {
    const collectedData: {
      message?: string;
      fromExtension?: string | undefined;
      stackTrace?: string | undefined;
    } = {};
    // Attach a catch handler to the promise to handle the rejection
    promise.catch(error => {
      // Collect relevant data
      if (isError(error)) {
        collectedData.message = error.message;
        collectedData.stackTrace = error.stack ?? 'No stack trace available';
      } else if (isString(error)) {
        collectedData.message = error;
      }
    });
    // Capture stack trace if available
    collectedData.stackTrace ??= reason ? reason.stack : 'No stack trace available';

    // make an attempt to isolate the first reference to one of our extensions from the stack
    const dxExtension = collectedData.stackTrace
      ?.split(os.EOL)
      .filter(l => l.includes('at '))
      .flatMap(l => l.split(path.sep))
      .find(w => w.startsWith('salesforcedx-vscode'));

    getRuntime().runFork(
      getEnableAllExceptionCatcher().pipe(
        Effect.flatMap(exceptionCatcher => {
          // Send detailed telemetry data for only dx extensions by default.
          // If the exception catcher is enabled, send telemetry data for all extensions.
          if (!dxExtension && !exceptionCatcher) return Effect.void;

          collectedData.fromExtension = dxExtension;
          return (
            exceptionCatcher
              ? Effect.logDebug('Debug mode is enabled', { errorData: JSON.stringify(collectedData) })
              : Effect.void
          ).pipe(
            Effect.andThen(
              Effect.fail(reason).pipe(
                Effect.withSpan('unhandledRejection', {
                  attributes: { message: JSON.stringify(collectedData) },
                  root: true
                })
              )
            )
          );
        })
      )
    );
  });
};

export type SalesforceVSCodeCoreApi = {
  workspaceContextUtils: typeof workspaceContextUtils;
  services: {
    ChannelService: typeof ChannelService;
    TelemetryService: typeof TelemetryService;
    WorkspaceContext: typeof WorkspaceContext;
    CommandEventDispatcher: typeof CommandEventDispatcher;
  };
};
