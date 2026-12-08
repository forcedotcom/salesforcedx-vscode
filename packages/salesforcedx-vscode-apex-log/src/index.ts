/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  closeExtensionScope,
  ExtensionPackageJsonSchema,
  ExtensionProviderService,
  type ExtensionPackageJson,
  getExtensionScope
} from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { registerAnonymousApexExecuteCodeLensProvider } from './commands/anonymousApexExecuteCodeLensProvider';
import { createAnonymousApexScriptCommand } from './commands/createAnonymousApexScript';
import { createApexClassCommand } from './commands/createApexClass';
import { createApexTriggerCommand } from './commands/createApexTrigger';
import { executeAnonymousCommand } from './commands/executeAnonymous';
import { logGetCommand } from './commands/logGet';
import { openLogsFolderCommand } from './commands/openLogsFolder';
import {
  changeDebugLevelCommand,
  createLogLevelCommand,
  createTraceFlagForCurrentUserCommand,
  createTraceFlagForUserCommand,
  deleteDebugLevelForIdCommand,
  deleteTraceFlagForCurrentUserCommand,
  deleteTraceFlagForIdCommand,
  editDebugLevelCommand,
  openTraceFlagsCommand
} from './commands/traceflags/traceflagsCommands';
import { createLogAutoCollect } from './logs/logAutoCollect';
import { logViewCommand, registerLogPanel } from './logs/panel/logPanel';
import { CurrentTraceFlags } from './services/apexLogState';
import { buildAllServicesLayer } from './services/extensionProvider';
import { disposeRuntime, getRuntime, setAllServicesLayer } from './services/runtime';
import { createTraceFlagStatusBar } from './statusBar/traceFlagStatusBar';
import { traceFlagCleanupScheduler } from './traceFlagCleanupScheduler';
import { registerTraceFlagsCodeLensProvider } from './traceFlags/traceFlagsCodeLensProvider';
import { SCHEME as TRACE_FLAGS_SCHEME, TraceFlagsContentProviderService } from './traceFlags/traceFlagsContentProvider';

export const activate = async (context: vscode.ExtensionContext): Promise<void> => {
  const extensionScope = Effect.runSync(getExtensionScope());
  setAllServicesLayer(buildAllServicesLayer(context, 'Salesforce Apex Log'));
  await getRuntime().runPromise(Scope.provide(extensionScope)(activation(context)));
};

export const deactivate = async (): Promise<void> => {
  await getRuntime().runPromise(deactivation()).finally(disposeRuntime);
};

const activation = Effect.fn('activation')(function* (context: vscode.ExtensionContext) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const emptyPjson: ExtensionPackageJson = {};
  const pjson = yield* Schema.decodeUnknownEffect(ExtensionPackageJsonSchema)(context.extension.packageJSON).pipe(
    Effect.catch(() => Effect.succeed(emptyPjson))
  );
  const displayName = pjson.displayName ?? 'Salesforce Apex Log';
  yield* api.v2.services.ChannelService.use(service => service.appendToChannel(`${displayName} extension activating`));
  const registerCommand = api.v2.services.registerCommandWithRuntime(getRuntime());
  const scope = yield* getExtensionScope();

  const currentTraceFlagsRef = yield* CurrentTraceFlags;
  yield* Effect.all(
    [
      // init the traceFlagRef
      Effect.forkIn(
        api.v2.services.TraceFlagService.use(service => service.getTraceFlags()).pipe(
          Effect.catch(() => Effect.succeed([])),
          Effect.flatMap(flags => SubscriptionRef.set(currentTraceFlagsRef, flags))
        ),
        scope
      ).pipe(Effect.asVoid),
      registerLogPanel(context),
      registerCommand('sf.apex.log.get', logGetCommand),
      registerCommand('sf.apex.log.view', logViewCommand),
      registerCommand('sf.apex.log.openFolder', openLogsFolderCommand),
      registerCommand('sf.apex.generate.class', createApexClassCommand),
      registerCommand('sf.apex.generate.trigger', createApexTriggerCommand),
      registerCommand('sf.apex.traceFlags.open', () => openTraceFlagsCommand()),
      registerCommand('sf.apex.traceFlags.createForCurrentUser', () => createTraceFlagForCurrentUserCommand()),
      registerCommand('sf.apex.traceFlags.deleteForCurrentUser', () => deleteTraceFlagForCurrentUserCommand()),
      registerCommand('sf.apex.traceFlags.createForUser', () => createTraceFlagForUserCommand()),
      registerCommand('sf.apex.traceFlags.createLogLevel', () => createLogLevelCommand()),
      registerCommand('sf.apex.traceFlags.deleteForId', (traceFlagId?: string) =>
        deleteTraceFlagForIdCommand(traceFlagId)
      ),
      registerCommand('sf.apex.traceFlags.changeDebugLevel', (traceFlagId: string) =>
        changeDebugLevelCommand(traceFlagId)
      ),
      registerCommand('sf.apex.traceFlags.editDebugLevel', editDebugLevelCommand),
      registerCommand('sf.apex.traceFlags.deleteDebugLevelForId', (debugLevelId?: string) =>
        deleteDebugLevelForIdCommand(debugLevelId)
      ),
      registerCommand('sf.create.anonymous.apex.script', createAnonymousApexScriptCommand),
      registerCommand('sf.anon.apex.execute.document', () => executeAnonymousCommand(false)),
      registerCommand('sf.anon.apex.execute.selection', () => executeAnonymousCommand(true)),

      Effect.forkIn(createTraceFlagStatusBar(), scope).pipe(Effect.asVoid),
      Effect.forkIn(createLogAutoCollect(), scope).pipe(Effect.asVoid),
      Effect.forkIn(traceFlagCleanupScheduler(), scope).pipe(Effect.asVoid),
      registerTraceFlagsCodeLensProvider(context),
      registerAnonymousApexExecuteCodeLensProvider(context)
    ],

    { concurrency: 'unbounded' }
  );

  const { provider } = yield* TraceFlagsContentProviderService;
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(TRACE_FLAGS_SCHEME, provider));

  const isAnonApexDoc = (doc: vscode.TextDocument) => doc.languageId === 'apex' || doc.languageId === 'apex-anon';
  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument(doc => {
      if (!isAnonApexDoc(doc)) return;
      void getRuntime().runPromise(
        api.v2.services.ExecuteAnonymousService.use(service => service.clearDiagnostics(doc.uri))
      );
    })
  );

  yield* api.v2.services.ChannelService.use(service => service.appendToChannel(`${displayName} activation complete.`));
});

const deactivation = Effect.fn('deactivation')(function* () {
  yield* closeExtensionScope();
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const displayName = yield* api.v2.services.ExtensionContextService.use(service =>
    service.getDisplayName.pipe(Effect.map(name => name ?? 'Salesforce Apex Log'))
  );
  yield* api.v2.services.ChannelService.use(service =>
    service.appendToChannel(`${displayName} extension deactivated!`)
  );
});
