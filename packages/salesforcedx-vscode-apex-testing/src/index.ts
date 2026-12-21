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
import { URI } from 'vscode-uri';
import { CodeCoverageHandler, watchCoverageDecorations } from './codecoverage/colorizer';
import { configureCoverage } from './codecoverage/coveragePreferences';
import { StatusBarToggle } from './codecoverage/statusBarToggle';
import { registerTestRunCodeLensProducer } from './codelens/testRunCodeLensProducer';
import { apexTestRun } from './commands/apexTestRun';
import {
  apexDebugClassRunCodeActionDelegate,
  apexDebugMethodRunCodeActionDelegate,
  apexTestClassRunCodeAction,
  apexTestLastClassRunCodeAction,
  apexTestLastMethodRunCodeAction,
  apexTestMethodRunCodeAction
} from './commands/apexTestRunCodeAction';
import { apexTestSuiteCreate, apexTestSuiteEdit, apexTestSuiteRun } from './commands/apexTestSuite';
import { nls } from './messages';
import { registerOrgOnlyRetrieveCodeLensProvider } from './retrieve/orgOnlyRetrieveCodeLensProvider';
import { buildAllServicesLayer, getApexTestingRuntime, setAllServicesLayer } from './services/extensionProvider';
import { apexTestingDiagnostics } from './utils/diagnostics';
import { registerApexTestResultsView } from './views/apexTestResultsView';
import { registerOrgAggregateCoverageView } from './views/orgAggregateCoverageView';
import { disposeTestController, getTestController } from './views/testController';
import { setupApexMetadataChangeWatcher } from './watchers/apexMetadataChangeWatcher';
import { initializeTestDiscovery } from './watchers/testDiscovery';
import { setupTestResultsFileWatcher } from './watchers/testResultsFileWatcher';

/** Effect-based activation that provides automatic timing via span */
const activateEffect = Effect.fn('apex-testing.activation')(function* (context: vscode.ExtensionContext) {
  yield* Effect.log('Salesforce Apex Testing extension is activating...');

  // Check if we're in a Salesforce project (also sets VS Code context as side effect)
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* registerTestRunCodeLensProducer(context);
  const projectService = yield* api.v2.services.ProjectService;
  const isSalesforceProject = yield* projectService.isSalesforceProject();

  const coverage = isSalesforceProject ? yield* configureCoverage(context.globalStorageUri) : undefined;

  // Only set up project-specific features if we're in a Salesforce project
  if (isSalesforceProject) {
    // Register the output channel at activation; test discovery no longer writes to it until requested.
    yield* (yield* api.v2.services.ChannelService).getChannel;
    const testController = getTestController();
    yield* Effect.log('[Apex Testing] Test controller created');

    const scope = yield* getExtensionScope();
    yield* Effect.all(
      [
        Effect.forkIn(testController.watchRunProfileCoverage(), scope),
        Effect.forkIn(setupTestResultsFileWatcher(testController), scope),
        Effect.forkIn(setupApexMetadataChangeWatcher(testController), scope),
        Effect.forkIn(initializeTestDiscovery(testController), scope)
      ],
      { concurrency: 'unbounded' }
    );

    registerOrgOnlyRetrieveCodeLensProvider(context);
    context.subscriptions.push(registerApexTestResultsView(context.extensionUri));
  }

  // Register Effect-pipeline commands via the runtime so spans/tracing/error-handling and
  // UserCancellationError swallowing are wired by registerCommandWithRuntime.
  const registerCommand = api.v2.services.registerCommandWithRuntime(getApexTestingRuntime());
  const aggregateCoverage = isSalesforceProject ? registerOrgAggregateCoverageView(context.extensionUri) : undefined;
  if (aggregateCoverage) context.subscriptions.push(aggregateCoverage);
  yield* Effect.all([
    registerCommand('sf.apex.test.run', apexTestRun),
    registerCommand('sf.apex.test.suite.create', apexTestSuiteCreate),
    registerCommand('sf.apex.test.suite.edit', apexTestSuiteEdit),
    registerCommand('sf.apex.test.suite.run', apexTestSuiteRun),
    registerCommand('sf.apex.test.class.run', apexTestClassRunCodeAction),
    registerCommand('sf.apex.test.last.class.run', apexTestLastClassRunCodeAction),
    registerCommand('sf.apex.test.method.run', apexTestMethodRunCodeAction),
    registerCommand('sf.apex.test.last.method.run', apexTestLastMethodRunCodeAction),
    ...(aggregateCoverage ? [registerCommand('sf.apex.org.aggregateCoverage', () => aggregateCoverage.fetch)] : [])
  ]);

  const statusBarToggle = new StatusBarToggle(coverage?.highlightingEnabled);
  const colorizer = new CodeCoverageHandler(statusBarToggle, coverage?.savePreference);
  // apexTestingDiagnostics: single shared diagnostic collection for apex test failures
  context.subscriptions.push(registerCommands(statusBarToggle, colorizer), apexTestingDiagnostics);

  yield* Effect.forkIn(watchCoverageDecorations(statusBarToggle), yield* getExtensionScope());

  yield* Effect.log('Salesforce Apex Testing extension is now active!');
});

export const activate = (context: vscode.ExtensionContext) => {
  setAllServicesLayer(buildAllServicesLayer(context, nls.localize('channel_name')));
  const extensionScope = getApexTestingRuntime().runSync(getExtensionScope());

  return getApexTestingRuntime().runPromise(Scope.provide(extensionScope)(activateEffect(context)));
};

const registerCommands = (statusBarToggle: StatusBarToggle, colorizer: CodeCoverageHandler): vscode.Disposable => {
  const apexToggleColorizerCmd = vscode.commands.registerCommand('sf.apex.toggle.colorizer', () =>
    colorizer.toggleCoverage()
  );

  // Customer-facing commands
  // The Apex LS emits these stable delegate IDs. The code-lens producer normally rewrites
  // them to the Effect command IDs, but retain the delegates for startup orders where an
  // already-open Apex document receives lenses before that registration completes.
  const apexTestClassRunDelegateCmd = vscode.commands.registerCommand(
    'sf.apex.test.class.run.delegate',
    async (testClass: string) => vscode.commands.executeCommand('sf.apex.test.class.run', testClass)
  );
  const apexDebugClassRunDelegateCmd = vscode.commands.registerCommand(
    'sf.apex.debug.class.run.delegate',
    apexDebugClassRunCodeActionDelegate
  );
  const apexTestMethodRunDelegateCmd = vscode.commands.registerCommand(
    'sf.apex.test.method.run.delegate',
    async (testMethod: string) => vscode.commands.executeCommand('sf.apex.test.method.run', testMethod)
  );
  const apexDebugMethodRunDelegateCmd = vscode.commands.registerCommand(
    'sf.apex.debug.method.run.delegate',
    apexDebugMethodRunCodeActionDelegate
  );
  const retrieveOrgOnlyClassCmd = vscode.commands.registerCommand(
    'sf.apex.test.orgOnlyClass.retrieve',
    async (target?: vscode.TestItem | URI) => {
      if (!target) {
        const activeUri = vscode.window.activeTextEditor?.document.uri;
        if (activeUri) {
          await getTestController().retrieveOrgOnlyClassFromUri(URI.revive(activeUri));
        }
        return;
      }
      if ('scheme' in target) {
        await getTestController().retrieveOrgOnlyClassFromUri(URI.revive(target));
        return;
      }
      await getTestController().retrieveOrgOnlyClass(target);
    }
  );
  const openOrgOnlyTestCmd = vscode.commands.registerCommand(
    'sf.apex.test.openOrgOnlyTest',
    async (test: vscode.TestItem) => {
      await getTestController().openOrgOnlyTest(test);
    }
  );
  const apexTestRefreshCmd = vscode.commands.registerCommand('sf.apex.test.refresh', async () => {
    await getTestController().refresh();
  });
  const apexTestClearResultsCmd = vscode.commands.registerCommand('sf.apex.test.results.clear', async () => {
    await getTestController().clearResults();
  });
  const apexTestingWalkthroughOpenCmd = vscode.commands.registerCommand('sf.apex.testing.walkthrough.open', () =>
    vscode.commands.executeCommand(
      'workbench.action.openWalkthrough',
      'salesforce.salesforcedx-vscode-apex-testing#sf.apex.testing.explorer',
      false
    )
  );

  return vscode.Disposable.from(
    apexToggleColorizerCmd,
    statusBarToggle,
    apexTestClassRunDelegateCmd,
    apexDebugClassRunDelegateCmd,
    apexTestMethodRunDelegateCmd,
    apexDebugMethodRunDelegateCmd,
    retrieveOrgOnlyClassCmd,
    openOrgOnlyTestCmd,
    apexTestRefreshCmd,
    apexTestClearResultsCmd,
    apexTestingWalkthroughOpenCmd
  );
};

export const deactivate = () => {
  void getApexTestingRuntime().runPromise(closeExtensionScope());
  disposeTestController();
};
