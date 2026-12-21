/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import type { ResultSource } from './apexTestResultsModel';
import type { OrgAggregateCoverageSnapshot, OrgAggregateCoverageStatus } from './webview/orgAggregateCoverageElement';
import type { ComponentCoverageRow, CoverageGaps, ResultsLabels } from './webview/resultsTypes';
import { getAggregateCodeCoverage, type AggregateCodeCoverageResult } from '@salesforce/apex-node/effect';
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { Utils, type URI } from 'vscode-uri';
import { APEX_ORG_AGGREGATE_COVERAGE_TREEMAP_VIEW_ID, APEX_ORG_AGGREGATE_COVERAGE_VIEW_ID } from '../constants';
import { nls } from '../messages';
import { messages } from '../messages/i18n';
import { getApexTestingRuntime } from '../services/extensionProvider';
import { getTestThresholds } from '../utils/testReportGenerator';
import { openApexTestResultSource } from './apexTestResultSource';

const COMMAND: ProgressAndSuccessCommandKey = messages.apex_org_aggregate_coverage_text;

const AggregateCoverageActionSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('ready') }),
  Schema.Struct({ type: Schema.Literal('open'), action: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('copyUncovered'), action: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('openTreemap'), actions: Schema.Array(Schema.Int) }),
  Schema.Struct({ type: Schema.Literal('filterTreemap'), actions: Schema.Array(Schema.Int) })
]);
const decodeAction = Schema.decodeUnknownOption(AggregateCoverageActionSchema);

const TreemapActionSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('ready') }),
  Schema.Struct({ type: Schema.Literal('open'), action: Schema.Int })
]);
const decodeTreemapAction = Schema.decodeUnknownOption(TreemapActionSchema);

const labels = (coverageThreshold: number): ResultsLabels => ({
  empty: nls.localize('apex_org_aggregate_coverage_empty'),
  test: nls.localize('apex_test_results_test'),
  tests: nls.localize('apex_test_results_tests'),
  components: nls.localize('apex_test_results_components_tab'),
  apexClass: nls.localize('apex_test_results_apex_class'),
  apexTrigger: nls.localize('apex_test_results_apex_trigger'),
  type: nls.localize('apex_test_results_type'),
  outcome: nls.localize('apex_test_results_outcome'),
  coverage: nls.localize('apex_test_results_coverage'),
  runtime: nls.localize('apex_test_results_runtime'),
  runtimeHelp: nls.localize('apex_test_results_runtime_help'),
  editCoverageThreshold: nls.localize('apex_test_results_edit_coverage_threshold'),
  editRuntimeThreshold: nls.localize('apex_test_results_edit_runtime_threshold'),
  runtimeThreshold: '',
  unavailable: nls.localize('apex_test_results_coverage_unavailable'),
  low: nls.localize('apex_test_results_low_coverage'),
  meetsThreshold: nls.localize('apex_test_results_meets_coverage_threshold'),
  coverageHelp: nls.localize('apex_test_results_coverage_help'),
  warningCoverage: nls.localize('apex_test_results_coverage_warning_legend', coverageThreshold),
  goodCoverage: nls.localize('apex_test_results_coverage_good_legend', coverageThreshold),
  coverageExplanation: nls.localize('apex_test_results_coverage_explanation'),
  componentCoverageExplanation: nls.localize('apex_org_aggregate_coverage_explanation'),
  coverageTreemap: nls.localize('apex_test_results_coverage_treemap'),
  coverageTreemapHelp: nls.localize('apex_test_results_coverage_treemap_help'),
  localNamespace: nls.localize('apex_test_results_local_namespace'),
  openCoverageTreemap: nls.localize('apex_test_results_open_coverage_treemap'),
  lines: nls.localize('apex_test_results_lines'),
  uncoveredLines: nls.localize('apex_test_results_uncovered_lines'),
  copyUncovered: nls.localize('apex_test_results_copy_uncovered'),
  filterHelp: nls.localize('apex_test_results_filter_help'),
  filterPlaceholder: nls.localize('apex_test_results_filter_placeholder'),
  filter: nls.localize('apex_test_results_filter'),
  filterComponents: nls.localize('apex_test_results_filter_components'),
  failedOnly: nls.localize('apex_test_results_failed_only'),
  failedTestsOnly: nls.localize('apex_test_results_failed_tests_only'),
  belowThresholdOnly: nls.localize('apex_test_results_below_threshold_only'),
  noMatches: nls.localize('apex_test_results_no_matches'),
  noMatchingComponents: nls.localize('apex_test_results_no_matching_components'),
  expandAll: nls.localize('apex_test_results_expand_all'),
  collapseAll: nls.localize('apex_test_results_collapse_all'),
  collapse: nls.localize('apex_test_results_collapse'),
  opening: nls.localize('apex_test_results_opening'),
  recentRuns: nls.localize('apex_test_results_recent_runs'),
  latestRun: nls.localize('apex_test_results_latest_run'),
  viewReport: nls.localize('apex_test_results_view_report'),
  copyReport: nls.localize('apex_test_results_copy_report'),
  reportCopied: nls.localize('apex_test_results_report_copied'),
  reportCopyFailed: nls.localize('apex_test_results_report_copy_failed'),
  pending: nls.localize('apex_test_results_pending'),
  viewCurrentRun: nls.localize('apex_test_results_view_current_run'),
  outcomes: {
    Pass: nls.localize('apex_test_results_pass'),
    Fail: nls.localize('apex_test_results_fail'),
    CompileFail: nls.localize('apex_test_results_compile_fail'),
    Skip: nls.localize('apex_test_results_skip')
  }
});

const webviewHtml = (webview: vscode.Webview, resources: URI, scripts: URI, element: string, script: string) => {
  const css = webview.asWebviewUri(Utils.joinPath(resources, 'results.css')).toString();
  const js = webview.asWebviewUri(Utils.joinPath(scripts, script)).toString();
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
  <link rel="stylesheet" href="${css}">
  <script defer src="${js}"></script>
</head>
<body>
  <${element}></${element}>
</body>
</html>`;
};

type CoverageDisplay = {
  readonly components: readonly ComponentCoverageRow[];
  readonly gaps: Readonly<Record<number, CoverageGaps>>;
  readonly sources: readonly ResultSource[];
  readonly copyText: ReadonlyMap<number, string>;
  readonly orgId?: string;
  readonly coverageThreshold: number;
  readonly labels: ResultsLabels;
};

const toDisplay = (
  coverage: AggregateCodeCoverageResult,
  orgId: string | undefined,
  coverageThreshold: number
): CoverageDisplay => {
  const sources: ResultSource[] = [];
  const copyText = new Map<number, string>();
  const gaps: Record<number, CoverageGaps> = {};
  const addSource = (source: ResultSource) => sources.push(source) - 1;
  const components = coverage.codeCoverageResults.map(result => {
    const source: ResultSource = { kind: 'coverage', type: result.type, id: result.apexId };
    const action = addSource(source);
    const ranges = result.uncoveredLines.map(line => ({
      label: String(line),
      action: addSource({ ...source, position: { line: line - 1, column: 0 } })
    }));
    if (ranges.length > 0) {
      gaps[action] = {
        count: ranges.length,
        label: nls.localize('apex_test_results_show_uncovered', ranges.length, result.name),
        ranges
      };
      copyText.set(action, `${result.name}: ${ranges.map(range => range.label).join(', ')}`);
    }
    return {
      name: result.namespace ? `${result.namespace}.${result.name}` : result.name,
      namespace: result.namespace,
      type: result.type,
      percentage: Number.parseFloat(result.percentage),
      lines: result.numLinesCovered + result.numLinesUncovered,
      uncoveredLines: result.uncoveredLines.length,
      low: Number.parseFloat(result.percentage) < coverageThreshold,
      action,
      ...(gaps[action] && { gapAction: action })
    } satisfies ComponentCoverageRow;
  });
  return { components, gaps, sources, copyText, orgId, coverageThreshold, labels: labels(coverageThreshold) };
};

type TreemapView = {
  view?: vscode.WebviewView;
  ready: boolean;
  actions?: readonly number[];
};

export const registerOrgAggregateCoverageView = (extensionUri: URI) => {
  const runtime = getApexTestingRuntime();
  const state: {
    display?: CoverageDisplay;
    status?: OrgAggregateCoverageStatus;
    view?: vscode.WebviewView;
    treemap: TreemapView;
  } = {
    treemap: { ready: false }
  };
  const publishTreemap = () => {
    const { display, treemap } = state;
    if (!display || !treemap.ready || !treemap.view) return;
    const components = treemap.actions
      ? display.components.filter(component => treemap.actions?.includes(component.action))
      : display.components;
    runtime.runFork(
      Effect.tryPromise(() =>
        Promise.resolve(
          treemap.view?.webview.postMessage(
            components.length > 0
              ? {
                  type: 'treemap' as const,
                  components,
                  strings: display.labels,
                  coverageThreshold: display.coverageThreshold
                }
              : { type: 'clearTreemap' as const }
          )
        )
      )
    );
  };
  const publish = () => {
    const { display, status, view } = state;
    if (!view) return;
    const event: OrgAggregateCoverageSnapshot | OrgAggregateCoverageStatus | undefined =
      status ??
      (display && {
        type: 'coverage',
        components: display.components,
        gaps: display.gaps,
        coverageThreshold: display.coverageThreshold,
        strings: display.labels
      });
    if (!event) return;
    runtime.runFork(Effect.tryPromise(() => Promise.resolve(view.webview.postMessage(event))));
  };
  const clearTreemap = () => {
    const view = state.treemap.view;
    if (view)
      runtime.runFork(Effect.tryPromise(() => Promise.resolve(view.webview.postMessage({ type: 'clearTreemap' }))));
  };
  const fetch = Effect.fn('OrgAggregateCoverage.fetch')(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const notificationMode = yield* api.v2.services.NotificationModeService;
    const { promptService, progressLocation, connection, targetOrg } = yield* Effect.all({
      promptService: api.v2.services.PromptService,
      progressLocation: notificationMode.getProgressLocation(COMMAND),
      connection: api.v2.services.ConnectionService.use(service => service.getConnection()),
      targetOrg: api.v2.services.TargetOrgRef
    });
    state.status = { type: 'loading', message: nls.localize('apex_org_aggregate_coverage_fetching') };
    yield* Effect.tryPromise(() => vscode.commands.executeCommand(`${APEX_ORG_AGGREGATE_COVERAGE_VIEW_ID}.focus`));
    publish();
    clearTreemap();
    const coverage = yield* getAggregateCodeCoverage(connection, new Set()).pipe(
      promptService.withCancellableProgress(nls.localize('apex_org_aggregate_coverage_fetching'), progressLocation),
      Effect.tapError(error =>
        Effect.sync(() => {
          state.status = { type: 'error', message: getMessageFromError(error) };
          publish();
        })
      )
    );
    const { coverageThresholdPercent } = yield* getTestThresholds();
    const { orgId } = yield* SubscriptionRef.get(targetOrg);
    state.display = toDisplay(coverage, orgId, coverageThresholdPercent);
    state.status = undefined;
    publish();
    publishTreemap();
    yield* notificationMode.showSuccessNotification(
      COMMAND,
      nls.localize('apex_org_aggregate_coverage_fetched', coverage.codeCoverageResults.length)
    );
  });
  const openSource = Effect.fn('OrgAggregateCoverage.openSource')(function* (action: number) {
    const display = state.display;
    const source = display?.sources[action];
    if (!display?.orgId || !source) return;
    yield* openApexTestResultSource(
      source,
      display.orgId,
      vscode.env.uiKind === vscode.UIKind.Web ? 'retrieve' : 'preview'
    ).pipe(
      Effect.catch(error =>
        Effect.sync(
          () =>
            void vscode.window.showErrorMessage(
              nls.localize('apex_test_results_open_failed', getMessageFromError(error))
            )
        )
      ),
      Effect.ensuring(
        Effect.tryPromise(() => Promise.resolve(state.view?.webview.postMessage({ type: 'sourceSettled' }))).pipe(
          Effect.ignore
        )
      )
    );
  });
  const copyUncovered = Effect.fn('OrgAggregateCoverage.copyUncovered')(function* (action: number) {
    const content = state.display?.copyText.get(action);
    if (!content) return;
    yield* Effect.tryPromise(() => vscode.env.clipboard.writeText(content)).pipe(
      Effect.tap(() =>
        Effect.sync(() => vscode.window.setStatusBarMessage(nls.localize('apex_test_results_uncovered_copied'), 2000))
      ),
      Effect.catch(error => Effect.logWarning('Unable to copy uncovered Apex lines', error))
    );
  });
  const resolveCoverage = (view: vscode.WebviewView) => {
    const resources = Utils.joinPath(extensionUri, 'resources', 'testResults');
    const scripts = Utils.joinPath(extensionUri, 'dist', 'webviews');
    view.webview.options = { enableScripts: true, localResourceRoots: [resources, scripts] };
    view.webview.html = webviewHtml(
      view.webview,
      resources,
      scripts,
      'apex-org-aggregate-coverage',
      'apex-org-aggregate-coverage.js'
    );
    state.view = view;
    const messageSubscription = view.webview.onDidReceiveMessage((input: unknown) => {
      const action = decodeAction(input);
      if (Option.isNone(action)) return;
      switch (action.value.type) {
        case 'ready':
          publish();
          break;
        case 'filterTreemap': {
          const { actions } = action.value;
          state.treemap.actions = actions;
          publishTreemap();
          break;
        }
        case 'openTreemap': {
          const { actions } = action.value;
          state.treemap.actions = actions;
          publishTreemap();
          runtime.runFork(
            Effect.tryPromise(() =>
              vscode.commands.executeCommand(`${APEX_ORG_AGGREGATE_COVERAGE_TREEMAP_VIEW_ID}.focus`)
            )
          );
          break;
        }
        case 'open':
          runtime.runFork(openSource(action.value.action));
          break;
        case 'copyUncovered':
          runtime.runFork(copyUncovered(action.value.action));
          break;
      }
    });
    view.onDidDispose(() => {
      messageSubscription.dispose();
      if (state.view === view) state.view = undefined;
    });
  };
  const resolveTreemap = (view: vscode.WebviewView) => {
    const resources = Utils.joinPath(extensionUri, 'resources', 'testResults');
    const scripts = Utils.joinPath(extensionUri, 'dist', 'webviews');
    view.webview.options = { enableScripts: true, localResourceRoots: [resources, scripts] };
    view.webview.html = webviewHtml(
      view.webview,
      resources,
      scripts,
      'apex-coverage-treemap',
      'apex-coverage-treemap.js'
    );
    state.treemap.view = view;
    const messageSubscription = view.webview.onDidReceiveMessage((input: unknown) => {
      const action = decodeTreemapAction(input);
      if (Option.isNone(action)) return;
      if (action.value.type === 'ready') {
        state.treemap.ready = true;
        publishTreemap();
      } else {
        runtime.runFork(openSource(action.value.action));
      }
    });
    const visibility = view.onDidChangeVisibility(() => {
      if (view.visible) publishTreemap();
    });
    view.onDidDispose(() => {
      messageSubscription.dispose();
      visibility.dispose();
      if (state.treemap.view === view) {
        state.treemap.view = undefined;
        state.treemap.ready = false;
      }
    });
  };
  return Object.assign(
    vscode.Disposable.from(
      vscode.window.registerWebviewViewProvider(APEX_ORG_AGGREGATE_COVERAGE_VIEW_ID, {
        resolveWebviewView: resolveCoverage
      }),
      vscode.window.registerWebviewViewProvider(APEX_ORG_AGGREGATE_COVERAGE_TREEMAP_VIEW_ID, {
        resolveWebviewView: resolveTreemap
      })
    ),
    { fetch: fetch() }
  );
};
