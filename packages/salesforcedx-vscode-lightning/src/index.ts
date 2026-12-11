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
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as PubSub from 'effect/PubSub';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { type ExtensionContext, workspace } from 'vscode';
import { DidChangeConfigurationNotification } from 'vscode-languageserver-protocol/browser';
import { URI } from 'vscode-uri';
import { affectsAuraDiscovery, affectsAuraIndex } from './auraFileChanges';
import AuraLspStatusBarItem from './auraLspStatusBarItem';
import { registerAuraAutoInsert } from './autoInsert';
import { createAuraAppCommand } from './commands/createAuraApp';
import { createAuraComponentCommand } from './commands/createAuraComponent';
import { createAuraEventCommand } from './commands/createAuraEvent';
import { createAuraInterfaceCommand } from './commands/createAuraInterface';
import { renameAuraCommand } from './commands/renameAura';
import { createLanguageClient } from './languageClient';
import { createAuraProjectRefresh } from './projectRefresh';
import { disposeRuntime, getRuntime, setAllServicesLayer } from './services/extensionProvider';
import { configureAuraPlugin } from './typescriptPlugin';

const activateCommands = Effect.fn('aura:activateCommands')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const register = api.v2.services.registerCommandWithRuntime(getRuntime());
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
  yield* activateCommands().pipe(Scope.provide(scope));
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.v2.services.ChannelService;
  const mode = yield* (yield* api.v2.services.SettingsService).getValueOrElse(
    LIGHTNING_SETTINGS_SECTION,
    'activationMode',
    'autodetect'
  );
  if (mode === 'off' || (workspace.workspaceFolders?.length ?? 0) === 0) return;
  // Build-time platform literal, not runtime environment configuration (including in the callbacks below).
  // @effect-diagnostics-next-line processEnvInEffect:off
  if (process.env.ESBUILD_PLATFORM === 'web' && !globalThis.crossOriginIsolated) {
    yield* channel.appendToChannel(
      'Full Aura JavaScript project diagnostics require a cross-origin-isolated web host. Hover and navigation remain available through the built-in TypeScript partial-semantic server.'
    );
  }
  const projectWide =
    workspace.getConfiguration().get<boolean>('js/ts.tsserver.web.projectWideIntellisense.enabled') ??
    workspace.getConfiguration().get<boolean>('typescript.tsserver.web.projectWideIntellisense.enabled');
  // @effect-diagnostics-next-line processEnvInEffect:off
  if (process.env.ESBUILD_PLATFORM === 'web' && globalThis.crossOriginIsolated && projectWide === false) {
    yield* channel.appendToChannel(
      'Full Aura JavaScript project diagnostics require web project-wide IntelliSense. Hover and navigation remain available through the built-in TypeScript partial-semantic server.'
    );
  }
  const changes = yield* api.v2.services.FileChangePubSub;
  const pendingChanges = yield* PubSub.subscribe(changes).pipe(Scope.provide(scope));
  const refreshReady = yield* Deferred.make<Effect.Success<ReturnType<typeof createAuraProjectRefresh>>['refresh']>();
  // Folder events during initial discovery/configuration wait for the same serialized refresh path.
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      workspace.onDidChangeWorkspaceFolders(() =>
        getRuntime().runFork(Deferred.await(refreshReady).pipe(Effect.flatten, Effect.forkIn(scope)))
      )
    ),
    subscription => Effect.sync(() => subscription.dispose())
  ).pipe(Scope.provide(scope));
  // @effect-diagnostics-next-line processEnvInEffect:off
  const { projects, refresh: refreshProjects } = yield* createAuraProjectRefresh(
    URI.from(context.extensionUri),
    // @effect-diagnostics-next-line processEnvInEffect:off
    process.env.ESBUILD_PLATFORM === 'web'
  ).pipe(Scope.provide(scope));
  const projectSetup = yield* SubscriptionRef.get(projects);
  yield* Deferred.succeed(refreshReady, refreshProjects);
  yield* Effect.addFinalizer(() =>
    // @effect-diagnostics-next-line processEnv:off
    configureAuraPlugin([], process.env.ESBUILD_PLATFORM === 'web').pipe(
      Effect.tapError(error => channel.appendToChannel(`Aura TypeScript plugin cleanup failed: ${String(error)}`)),
      Effect.ignore
    )
  ).pipe(Scope.provide(scope));
  // Subscribe before starting the client; SubscriptionRef replays the newest discovery after startup.
  yield* Stream.fromSubscription(pendingChanges).pipe(
    Stream.filterEffect(event =>
      SubscriptionRef.get(projects).pipe(Effect.map(snapshot => affectsAuraDiscovery(snapshot)(event)))
    ),
    Stream.debounce('500 millis'),
    Stream.runForEach(() => refreshProjects),
    Effect.forkIn(scope)
  );
  const waitForProject = mode === 'autodetect' && projectSetup.workspaceType === 'UNKNOWN';

  const clientScope = yield* Scope.fork(scope, 'sequential');
  const start = Effect.gen(function* () {
    const latest = yield* SubscriptionRef.get(projects);
    // Client and worker are acquired in this scope before start; rejected initialization releases both.
    const client = yield* createLanguageClient(URI.from(context.extensionUri), latest.workspaceType, {
      auraNamespaceRoots: latest.auraNamespaceRoots
    });
    const status = new AuraLspStatusBarItem();
    yield* Effect.addFinalizer(() => Effect.sync(() => status.dispose()));
    client.onNotification(AURA_SERVER_READY_NOTIFICATION, () => status.ready());
    const fsService = yield* api.v2.services.FsService;
    registerWorkspaceReadFileHandler(client, { fsService, runPromise: getRuntime().runPromise });
    yield* Effect.tryPromise(() => client.start());
    yield* registerAuraAutoInsert(client);
    yield* SubscriptionRef.changes(projects).pipe(
      Stream.map(updated => updated.auraNamespaceRoots),
      Stream.prepend([latest.auraNamespaceRoots]),
      Stream.changesWith(
        (previous, current) =>
          previous.length === current.length &&
          previous.every(
            (root, index) => root.uri === current[index]?.uri && root.namespace === current[index]?.namespace
          )
      ),
      Stream.drop(1),
      Stream.runForEach(updated =>
        Effect.tryPromise(() =>
          client.sendNotification(DidChangeConfigurationNotification.type, {
            settings: { auraNamespaceRoots: updated }
          })
        )
      ),
      Effect.forkIn(clientScope)
    );
    yield* Stream.fromPubSub(changes).pipe(
      Stream.filterEffect(event =>
        SubscriptionRef.get(projects).pipe(Effect.map(snapshot => affectsAuraIndex(snapshot)(event)))
      ),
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
      Stream.runDrain,
      Effect.forkIn(clientScope)
    );
  });
  const startClient = start.pipe(
    Scope.provide(clientScope),
    Effect.catchCause(cause =>
      Scope.close(clientScope, Exit.failCause(cause)).pipe(
        Effect.ensuring(channel.appendToChannel(`Aura language intelligence failed: ${Cause.pretty(cause)}`))
      )
    )
  );
  if (waitForProject) {
    yield* SubscriptionRef.changes(projects).pipe(
      Stream.filter(discovered => discovered.workspaceType !== 'UNKNOWN'),
      Stream.take(1),
      Stream.runForEach(() => startClient),
      Effect.forkIn(scope)
    );
  } else {
    yield* startClient;
  }
});

export const deactivate = (): Promise<void> => {
  Console.log('Aura Components Extension Deactivated').pipe(Effect.runSync);
  return closeResources();
};
