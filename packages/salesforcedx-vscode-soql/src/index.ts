/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { closeExtensionScope, ExtensionProviderService, getExtensionScope } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Scope from 'effect/Scope';
import * as vscode from 'vscode';
import { dataQuery, dataQueryDocument } from './commands/dataQuery';
import { queryPlan, queryPlanDocument } from './commands/queryPlan';
import { soqlBuilderToggle } from './commands/soqlBuilderToggle';
import { registerSoqlCodeLensProvider } from './commands/soqlCodeLensProvider';
import { soqlOpenNewTextEditor } from './commands/soqlFileCreate';
import { soqlOpenScratchQuery } from './commands/soqlScratchQuery';
import { SOQL_CONFIGURATION_NAME } from './constants';
import { SOQLEditorProvider } from './editor/soqlEditorProvider';
import { startLanguageClient, stopLanguageClient } from './lspClient/client';
import { QueryDataViewService } from './queryDataView/queryDataViewService';
import {
  buildAllServicesLayer,
  disposeSoqlRuntime,
  getSoqlRuntime,
  setAllServicesLayer
} from './services/extensionProvider';

export const activate = async (extensionContext: vscode.ExtensionContext): Promise<void> => {
  const extensionScope = Effect.runSync(getExtensionScope());
  setAllServicesLayer(buildAllServicesLayer(extensionContext));
  await getSoqlRuntime().runPromise(Scope.provide(extensionScope)(activateEffect(extensionContext)));
};

export const deactivate = async (): Promise<void> => {
  await getSoqlRuntime().runPromise(deactivateEffect()).finally(disposeSoqlRuntime);
};

export const activateEffect = Effect.fn(`activation:${SOQL_CONFIGURATION_NAME}`)(function* (
  context: vscode.ExtensionContext
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const svc = yield* api.v2.services.ChannelService;
  yield* svc.appendToChannel(`SOQL Extension Initializing in mode ${context.extensionMode}`);

  yield* Effect.sync(() => {
    context.subscriptions.push(SOQLEditorProvider.register(context));
    QueryDataViewService.register(context);
    registerSoqlCodeLensProvider(context);
  });

  const registerCommand = api.v2.services.registerCommandWithRuntime(getSoqlRuntime());
  yield* Effect.all(
    [
      registerCommand('soql.open.new.builder', soqlOpenScratchQuery),
      registerCommand('soql.open.new.text.editor', soqlOpenNewTextEditor),
      registerCommand('soql.builder.toggle', soqlBuilderToggle),
      registerCommand('soql.walkthrough.open', () =>
        Effect.promise(() =>
          vscode.commands.executeCommand(
            'workbench.action.openWalkthrough',
            'salesforce.salesforcedx-vscode-soql#soqlWalkthrough',
            false
          )
        )
      ),
      registerCommand('sf.data.query.selection', dataQuery),
      registerCommand('sf.data.query.document', dataQueryDocument),
      registerCommand('sf.data.query.explain.selection', queryPlan),
      registerCommand('sf.data.query.explain.document', queryPlanDocument)
    ],
    { concurrency: 'unbounded' }
  );

  yield* startLanguageClient(context);
  yield* svc.appendToChannel('SOQL Extension Activated');
});

export const deactivateEffect = Effect.fn(`deactivation:${SOQL_CONFIGURATION_NAME}`)(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const svc = yield* api.v2.services.ChannelService;
  yield* closeExtensionScope();
  yield* Effect.promise(() => stopLanguageClient() ?? Promise.resolve());
  yield* svc.appendToChannel('SOQL Extension Deactivated');
});
