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
  getExtensionScope
} from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { CodeLensRequest } from 'vscode-languageclient/node';
import ApexLSPStatusBarItem from './apexLspStatusBarItem';
import { APEX_TEST_COVERAGE_SETTING } from './constants';
import { checkAndResolveOrphanedLanguageServers } from './languageServerOrphanHandler';
import {
  getExceptionBreakpointInfo,
  getLineBreakpointInfo,
  gatherOpenAPIContext,
  isOpenAPIEligible,
  restartLanguageServerAndClient,
  createLanguageClient
} from './languageUtils';
import { configureApexLanguage } from './languageUtils/apexLanguageConfiguration';
import { languageClientManager } from './languageUtils/languageClientManager';
import { nls } from './messages';
import { setAllServicesLayer } from './services/extensionProvider';
import { disposeRuntime, getRuntime } from './services/runtime';

const capabilitySettingsChanged = (event: vscode.ConfigurationChangeEvent): boolean =>
  event.affectsConfiguration('salesforcedx-vscode-apex.advanced.capabilities');

export const activate = async (context: vscode.ExtensionContext) => {
  setAllServicesLayer(buildAllServicesLayer(context, nls.localize('channel_name')));
  await getRuntime().runPromise(activateEffect(context));
  return {
    getLineBreakpointInfo,
    getExceptionBreakpointInfo,
    gatherOpenAPIContext,
    isOpenAPIEligible,
    languageClientManager
  };
};

export const activateEffect = Effect.fn('activation:salesforcedx-vscode-apex')(function* (
  context: vscode.ExtensionContext
) {
  // fails with the typed NoWorkspaceOpenError from WorkspaceService when no workspace is open
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());

  const isSalesforceProject = yield* api.v2.services.ProjectService.use(service => service.isSalesforceProject());

  if (!isSalesforceProject) {
    return;
  }

  // start the language server and client
  const languageServerStatusBarItem = new ApexLSPStatusBarItem();
  languageClientManager.setStatusBarInstance(languageServerStatusBarItem);
  yield* createLanguageClient(context, languageServerStatusBarItem);

  yield* Effect.sync(() => {
    const configurationWatcher = vscode.workspace.onDidChangeConfiguration(event => {
      // The client reads its capability policy at startup.
      if (capabilitySettingsChanged(event)) {
        void vscode.commands.executeCommand('sf.apex.languageServer.restart', 'commandPalette');
      }
      if (event.affectsConfiguration(APEX_TEST_COVERAGE_SETTING)) {
        const feature = languageClientManager.getClientInstance()?.getFeature(CodeLensRequest.method);
        const emitters = new Set(
          vscode.workspace.textDocuments.map(document => feature?.getProvider(document)?.onDidChangeCodeLensEmitter)
        );
        emitters.forEach(emitter => emitter?.fire());
      }
    });
    context.subscriptions.push(configurationWatcher);

    // Javadoc support
    configureApexLanguage();

    // Commands
    const commands = registerCommands(context);
    context.subscriptions.push(commands);
  });

  // Resolve any orphan language servers in the background on the extension scope.
  const scope = yield* getExtensionScope();
  yield* Effect.forkIn(checkAndResolveOrphanedLanguageServers(), scope).pipe(Effect.asVoid);
});

const registerCommands = (context: vscode.ExtensionContext): vscode.Disposable =>
  vscode.commands.registerCommand('sf.apex.languageServer.restart', async (source?: 'commandPalette' | 'statusBar') => {
    await restartLanguageServerAndClient(context, source ?? 'commandPalette');
  });

// root: true → exports as a top-level span (not an orphaned child of any ambient span)
const deactivation = Effect.fn('apex.deactivation', { root: true })(function* () {
  // `ensuring` closes the extension scope even if stop() rejects. This disposes the output channel,
  // closes the client child scope, and flushes the apex.lsp.client span. `tryPromise`+`ignore` surfaces
  // the rejection then swallows it so deactivate() still resolves.
  yield* Effect.tryPromise(() => languageClientManager.getClientInstance()?.stop(30_000) ?? Promise.resolve()).pipe(
    Effect.ensuring(closeExtensionScope()),
    Effect.ignore
  );
});

export const deactivate = async () => {
  await getRuntime().runPromise(deactivation());
  // Dispose AFTER deactivation resolves (spans ended): closing the runtime scope runs the NodeSdk
  // finalizer (forceFlush → shutdown) so ended spans export instead of being dropped by the
  // BatchSpanProcessor's UNREF'd 5s timer on reload/teardown.
  await disposeRuntime();
};

export type {
  ApexClassOASEligibleRequestForLSPProtocol,
  ApexClassOASEligibleResponseForLSPProtocol
} from './apexLanguageClient';
export type { LanguageClientManager } from './languageUtils/languageClientManager';

// Export OAS schema types for other extensions to consume
export type {
  ApexClassOASEligibleRequest,
  ApexClassOASEligibleResponse,
  ApexClassOASEligibleResponses,
  ApexOASEligiblePayload,
  ApexClassOASGatherContextResponse,
  ApexOASClassDetail,
  ApexOASPropertyDetail,
  ApexOASMethodDetail,
  ApexOASInterface,
  ApexAnnotationDetail
} from './oasSchemas';

export type ApexVSCodeApi = {
  getLineBreakpointInfo: typeof getLineBreakpointInfo;
  getExceptionBreakpointInfo: typeof getExceptionBreakpointInfo;
  gatherOpenAPIContext: typeof gatherOpenAPIContext;
  isOpenAPIEligible: typeof isOpenAPIEligible;
  languageClientManager: typeof languageClientManager;
};
