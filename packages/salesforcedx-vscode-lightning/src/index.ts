/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  buildAllServicesLayer,
  closeExtensionScope,
  code2ProtocolConverter,
  ExtensionProviderService,
  getExtensionScope
} from '@salesforce/effect-ext-utils';
import {
  AURA_SERVER_READY_NOTIFICATION,
  LIGHTNING_SETTINGS_SECTION
} from '@salesforce/salesforcedx-lightning-lsp-common';
import { registerWorkspaceReadFileHandler } from '@salesforce/salesforcedx-lightning-lsp-common/workspaceReadFileHandler';
import * as Cause from 'effect/Cause';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as ExecutionStrategy from 'effect/ExecutionStrategy';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { type ExtensionContext, workspace } from 'vscode';
import { URI } from 'vscode-uri';
import AuraLspStatusBarItem from './auraLspStatusBarItem';
import { createAuraAppCommand } from './commands/createAuraApp';
import { createAuraComponentCommand } from './commands/createAuraComponent';
import { createAuraEventCommand } from './commands/createAuraEvent';
import { createAuraInterfaceCommand } from './commands/createAuraInterface';
import { renameAuraCommand } from './commands/renameAura';
import { createLanguageClient } from './languageClient';
import { setupAuraProjects } from './projectSetup';
import { disposeRuntime, getRuntime, setAllServicesLayer } from './services/extensionProvider';
import { configureAuraPlugin } from './typescriptPlugin';

const activateCommands = Effect.fn('aura:activateCommands')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const register = api.services.registerCommandWithRuntime(getRuntime());
  yield* register('sf.lightning.generate.app', createAuraAppCommand);
  yield* register('sf.lightning.generate.aura.component', createAuraComponentCommand);
  yield* register('sf.lightning.generate.event', createAuraEventCommand);
  yield* register('sf.lightning.generate.interface', createAuraInterfaceCommand);
  yield* register('sf.internal.lightning.generate.app', (uri?: URI) => createAuraAppCommand(uri, { internal: true }));
  yield* register('sf.internal.lightning.generate.aura.component', (uri?: URI) =>
    createAuraComponentCommand(uri, { internal: true })
  );
  yield* register('sf.internal.lightning.generate.event', (uri?: URI) =>
    createAuraEventCommand(uri, { internal: true })
  );
  yield* register('sf.internal.lightning.generate.interface', (uri?: URI) =>
    createAuraInterfaceCommand(uri, { internal: true })
  );
  yield* register('sf.lightning.aura.rename', renameAuraCommand);
});

const closeResources = (): Promise<void> => getRuntime().runPromise(closeExtensionScope()).finally(disposeRuntime);

export const activate = (context: ExtensionContext): Promise<void> => {
  setAllServicesLayer(buildAllServicesLayer(context, 'Aura Components'));
  return getRuntime()
    .runPromiseExit(activateEffect(context))
    .then(
      Exit.match({
        onSuccess: () => undefined,
        onFailure: cause =>
          cause.pipe(Effect.failCause, Effect.ensuring(Effect.promise(closeResources)), Effect.runPromise)
      })
    );
};

export const activateEffect = Effect.fn('activation:salesforcedx-vscode-lightning')(function* (
  context: ExtensionContext
) {
  const scope = yield* getExtensionScope();
  // Commands remain available when language intelligence is off or startup fails.
  yield* activateCommands().pipe(Scope.extend(scope));
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.services.ChannelService;
  const mode = yield* (yield* api.services.SettingsService).getValueOrElse(
    LIGHTNING_SETTINGS_SECTION,
    'activationMode',
    'autodetect'
  );
  if (mode === 'off' || (workspace.workspaceFolders?.length ?? 0) === 0) return;
  // Build-time platform literal, not runtime environment configuration (including in the callbacks below).
  // @effect-diagnostics-next-line effect/processEnvInEffect:off
  if (process.env.ESBUILD_PLATFORM === 'web' && !globalThis.crossOriginIsolated) {
    yield* channel.appendToChannel(
      'Aura JavaScript semantic support requires a cross-origin-isolated web host. Use a COI-enabled host or desktop VS Code. Aura markup remains available.'
    );
  }
  const projectWide =
    workspace.getConfiguration().get<boolean>('js/ts.tsserver.web.projectWideIntellisense.enabled') ??
    workspace.getConfiguration().get<boolean>('typescript.tsserver.web.projectWideIntellisense.enabled');
  // @effect-diagnostics-next-line effect/processEnvInEffect:off
  if (process.env.ESBUILD_PLATFORM === 'web' && globalThis.crossOriginIsolated && projectWide === false) {
    yield* channel.appendToChannel(
      'Aura JavaScript semantic support requires web project-wide IntelliSense. Enable js/ts.tsserver.web.projectWideIntellisense.enabled (typescript.tsserver.web.projectWideIntellisense.enabled on older hosts). Aura markup remains available.'
    );
  }
  const projectSetup = yield* setupAuraProjects(URI.from(context.extensionUri));
  // @effect-diagnostics-next-line effect/processEnvInEffect:off
  yield* configureAuraPlugin(projectSetup.auraNamespaceRootUris, process.env.ESBUILD_PLATFORM === 'web').pipe(
    Effect.tapError(error => channel.appendToChannel(`Aura TypeScript plugin configuration failed: ${String(error)}`)),
    Effect.ignore
  );
  yield* Effect.addFinalizer(() =>
    // @effect-diagnostics-next-line effect/processEnv:off
    configureAuraPlugin([], process.env.ESBUILD_PLATFORM === 'web').pipe(
      Effect.tapError(error => channel.appendToChannel(`Aura TypeScript plugin cleanup failed: ${String(error)}`)),
      Effect.ignore
    )
  ).pipe(Scope.extend(scope));
  const refreshProjects = setupAuraProjects(URI.from(context.extensionUri)).pipe(
    Effect.flatMap(updated =>
      // @effect-diagnostics-next-line effect/processEnv:off
      configureAuraPlugin(updated.auraNamespaceRootUris, process.env.ESBUILD_PLATFORM === 'web')
    ),
    Effect.tapError(error => channel.appendToChannel(`Aura project refresh failed: ${String(error)}`)),
    Effect.ignore
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => workspace.onDidChangeWorkspaceFolders(() => getRuntime().runFork(refreshProjects))),
    subscription => Effect.sync(() => subscription.dispose())
  ).pipe(Scope.extend(scope));
  if (mode === 'autodetect' && projectSetup.workspaceType === 'UNKNOWN') return;

  const clientScope = yield* Scope.fork(scope, ExecutionStrategy.sequential);
  const start = Effect.gen(function* () {
    // Client and worker are acquired in this scope before start; rejected initialization releases both.
    const client = yield* createLanguageClient(URI.from(context.extensionUri), projectSetup.workspaceType);
    const status = new AuraLspStatusBarItem();
    yield* Effect.addFinalizer(() => Effect.sync(() => status.dispose()));
    client.onNotification(AURA_SERVER_READY_NOTIFICATION, () => status.ready());
    const fsService = yield* api.services.FsService;
    registerWorkspaceReadFileHandler(client, { fsService, runPromise: getRuntime().runPromise });
    yield* Effect.tryPromise(() => client.start());
    const changes = yield* api.services.FileChangePubSub;
    yield* Stream.fromPubSub(changes).pipe(
      Stream.tap(event =>
        Effect.tryPromise(() =>
          client.sendNotification('workspace/didChangeWatchedFiles', {
            changes: [
              {
                uri: code2ProtocolConverter(event.uri),
                type: event.type === 'create' ? 1 : event.type === 'change' ? 2 : 3
              }
            ]
          })
        )
      ),
      Stream.filter(event => /(?:sfdx-project\.json|[jt]sconfig\.json|\.(?:cmp|app|intf|evt))$/.test(event.uri.path)),
      Stream.debounce('500 millis'),
      Stream.runForEach(() => refreshProjects),
      Effect.forkIn(clientScope)
    );
  });
  yield* start.pipe(
    Scope.extend(clientScope),
    Effect.catchAllCause(cause =>
      Scope.close(clientScope, Exit.failCause(cause)).pipe(
        Effect.ensuring(channel.appendToChannel(`Aura language intelligence failed: ${Cause.pretty(cause)}`))
      )
    )
  );
});

export const deactivate = (): Promise<void> => {
  Console.log('Aura Components Extension Deactivated').pipe(Effect.runSync);
  return closeResources();
};
