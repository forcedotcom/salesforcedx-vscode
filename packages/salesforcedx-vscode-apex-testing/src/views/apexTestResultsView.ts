/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { annotateRootSpan, ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as HashMap from 'effect/HashMap';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import {
  APEX_TEST_COVERAGE_TREEMAP_VIEW_ID,
  APEX_TESTING_SECTION,
  APEX_TEST_RESULTS_VIEW_ID,
  RETRIEVE_TEST_CODE_COVERAGE,
  TEST_COVERAGE_THRESHOLD_KEY,
  TEST_PERFORMANCE_THRESHOLD_KEY
} from '../constants';
import { nls } from '../messages';
import { getApexTestingRuntime } from '../services/extensionProvider';
import { getTestThresholds, openTestReport } from '../utils/testReportGenerator';
import { ApexTestExecutionService, type LiveApexTestRun } from './apexTestExecutionService';
import {
  buildComponentCoverageRows,
  buildComponentCoverageSummaries,
  buildResultRows,
  coverageKey,
  pendingTestSource,
  type ResultSource
} from './apexTestResultsModel';
import { openApexTestResultSource } from './apexTestResultSource';
import { trackApexTestResultsVisibility } from './apexTestResultsVisibility';
import {
  type ApexTestRun,
  mergeRecentRuns,
  readRecentTestRuns,
  testRunKey,
  testRunTimestamp
} from './apexTestRunHistory';
import {
  type ComponentCoverageRow,
  type CoverageEntry,
  type CoverageGaps,
  type ResultsAction,
  ResultsActionSchema,
  type ResultsEvent,
  type ResultRow,
  type ThresholdSetting
} from './webview/resultsTypes';

const thresholdNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 21 });

const decodeMessage = Schema.decodeUnknownOption(ResultsActionSchema);
const TreemapMessageSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('ready') }),
  Schema.Struct({ type: Schema.Literal('open'), action: Schema.Int })
]);
const decodeTreemapMessage = Schema.decodeUnknownOption(TreemapMessageSchema);

const sourceAction = Match.type<ResultSource>().pipe(
  Match.discriminatorsExhaustive('kind')({
    test: () => 'openTestSource',
    failure: () => 'openFailureSource',
    coverage: source => (source.position ? 'openUncoveredLine' : 'openCoveredSource')
  })
);

const webviewHtml = (
  webview: vscode.Webview,
  resources: URI,
  scripts: URI,
  element = 'apex-test-results',
  script = 'apex-test-results.js'
) => {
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

const postTreemap = (
  webview: vscode.Webview,
  components: readonly ComponentCoverageRow[],
  labels: ReturnType<typeof strings>,
  coverageThreshold: number
) =>
  Effect.tryPromise(() =>
    webview.postMessage(
      components.length > 0
        ? { type: 'treemap' as const, components, strings: labels, coverageThreshold }
        : { type: 'clearTreemap' as const }
    )
  );

type TreemapView = {
  view?: vscode.WebviewView;
  ready: boolean;
  readyPostPending: boolean;
  request?: () => void;
  componentActions?: readonly number[];
  post?: () => void;
  open?: (action: number) => void;
};

const strings = (coverageThreshold: number, performanceThresholdMs: number) => ({
  empty: nls.localize('apex_test_results_empty'),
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
  runtimeThreshold: nls.localize('apex_test_results_runtime_threshold', thresholdNumber.format(performanceThresholdMs)),
  unavailable: nls.localize('apex_test_results_coverage_unavailable'),
  low: nls.localize('apex_test_results_low_coverage'),
  meetsThreshold: nls.localize('apex_test_results_meets_coverage_threshold'),
  coverageHelp: nls.localize('apex_test_results_coverage_help'),
  warningCoverage: nls.localize('apex_test_results_coverage_warning_legend', coverageThreshold),
  goodCoverage: nls.localize('apex_test_results_coverage_good_legend', coverageThreshold),
  coverageExplanation: nls.localize('apex_test_results_coverage_explanation'),
  componentCoverageExplanation: nls.localize('apex_test_results_component_coverage_explanation'),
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

const describeOutcome = ({ failing, passing, skipped }: ApexTestRun['result']['summary']) =>
  skipped
    ? nls.localize('apex_test_results_run_outcome_with_skips', passing, failing, skipped)
    : nls.localize('apex_test_results_run_outcome', passing, failing);

const describeRun = (run: ApexTestRun) => {
  const firstClass = run.result.tests[0]?.apexClass.fullName;
  return {
    key: run.executionId ?? testRunKey(run),
    timestamp: testRunTimestamp(run),
    testClass: run.result.tests.every(test => test.apexClass.fullName === firstClass) ? firstClass : undefined,
    outcome: describeOutcome(run.result.summary)
  };
};

const liveStatus = (run: LiveApexTestRun) =>
  Match.value(run.phase).pipe(
    Match.when('submitting', () => nls.localize('apex_test_results_submitting')),
    Match.when('running', () =>
      Match.value(run.progress?.status).pipe(
        Match.when('Queued', () => nls.localize('apex_test_results_queued')),
        Match.when('Processing', () => nls.localize('apex_test_results_running')),
        Match.orElse(() => nls.localize('apex_test_results_preparing'))
      )
    ),
    Match.when('canceling', () => nls.localize('apex_test_results_canceling')),
    Match.when('finalizing', () => nls.localize('apex_test_results_preparing_report')),
    Match.when('canceled', () => nls.localize('apex_test_results_canceled')),
    Match.when('error', () =>
      run.serverId || !run.error
        ? nls.localize('apex_test_results_run_error')
        : nls.localize('apex_test_results_submission_error')
    ),
    Match.exhaustive
  );

const describeLiveRun = (run: LiveApexTestRun) => ({
  key: run.id,
  timestamp: run.startedAt,
  testClass: run.scope
});

const getLiveProgress = (run: LiveApexTestRun) => {
  const classesEnqueued = run.progress?.classesEnqueued ?? 0;
  if (classesEnqueued <= 1 && run.methods.length > 1) {
    const reported = new Set(run.result?.tests.map(test => test.fullName));
    const methodsCompleted = run.methods.filter(method => reported.has(method)).length;
    return {
      completed: methodsCompleted,
      total: run.methods.length,
      progressLabel: nls.localize(
        'apex_test_results_methods_complete',
        String(methodsCompleted),
        String(run.methods.length)
      )
    };
  }
  if (classesEnqueued <= 1) return undefined;
  const completed = run.progress?.classesCompleted ?? 0;
  return {
    completed,
    total: classesEnqueued,
    progressLabel: nls.localize('apex_test_results_classes_complete', String(completed), String(classesEnqueued))
  };
};

const buildTable = (
  run: ApexTestRun | undefined,
  live: LiveApexTestRun | undefined,
  coverageThreshold: number,
  performanceThresholdMs: number,
  includeComponents: boolean,
  includeComponentTests: boolean
) => {
  const sources: ResultSource[] = [];
  const copyText = new Map<number, string>();
  const coverageGaps: Record<number, CoverageGaps> = {};
  const coverageEntries = new Map<string, CoverageEntry>();
  const testActions = new Map<
    string,
    { readonly action: number; readonly failure?: number; readonly message?: string | null }
  >();
  const addAction = (source: ResultSource) => sources.push(source) - 1;
  const result = live?.result ?? run?.result;
  const rows: ResultRow[] = result
    ? buildResultRows(result, coverageThreshold, performanceThresholdMs).map(row => {
        const coverage = row.coverage.map(({ name, percentage, low, uncovered, source }): CoverageEntry => {
          const key = coverageKey(source.id);
          const existing = coverageEntries.get(key);
          if (existing) return existing;

          const action = addAction(source);
          const entry = { name, percentage, low, action };
          coverageEntries.set(key, entry);
          if (uncovered?.count && percentage !== 100) {
            const ranges = uncovered.ranges.map(({ start, end }) => ({
              label: start === end ? String(start) : `${start}–${end}`,
              action: addAction({ ...source, position: { line: start - 1, column: 0 } })
            }));
            coverageGaps[action] = {
              count: uncovered.count,
              label: nls.localize('apex_test_results_show_uncovered', uncovered.count, name),
              ranges
            };
            copyText.set(action, `${name}: ${ranges.map(range => range.label).join(', ')}`);
          }
          return entry;
        });
        const lowCount = coverage.filter(entry => entry.low).length;
        const count =
          coverage.length === 1
            ? nls.localize('apex_test_results_component')
            : nls.localize('apex_test_results_components', coverage.length);
        const testAction = addAction(row.source);
        testActions.set(row.name, {
          action: testAction,
          failure: row.failure ? addAction(row.failure) : undefined,
          message: row.message
        });
        return {
          failed: row.failed,
          name: row.name,
          outcome: row.outcome,
          runtime: row.runtime,
          runtimeMs: row.runtimeMs,
          isSlow: row.isSlow,
          message: row.message,
          action: testAction,
          failure: testActions.get(row.name)?.failure,
          coverage,
          lowCoverageCount: lowCount,
          coverageSummary: lowCount ? `${count} · ${nls.localize('apex_test_results_below', lowCount)}` : count
        };
      })
    : [];
  if (live && live.finishedAt === undefined && live.phase !== 'canceling') {
    const seen = new Set(rows.map(row => row.name));
    rows.push(
      ...live.methods
        .filter(name => !seen.has(name))
        .map(
          (name): ResultRow => ({
            name,
            action: addAction(pendingTestSource(name)),
            outcome: 'Pending',
            runtime: '–',
            runtimeMs: 0,
            isSlow: false,
            coverage: [],
            lowCoverageCount: 0,
            coverageSummary: '',
            failed: false
          })
        )
    );
  }
  const components =
    run && includeComponents
      ? (includeComponentTests
          ? buildComponentCoverageRows(run.result, coverageThreshold)
          : buildComponentCoverageSummaries(run.result, coverageThreshold)
        ).map(component => {
          const key = coverageKey(component.source.id);
          const entry = coverageEntries.get(key);
          const action = entry?.action ?? addAction(component.source);
          if (!entry && component.uncovered.count && component.percentage !== 100) {
            const ranges = component.uncovered.ranges.map(({ start, end }) => ({
              label: start === end ? String(start) : `${start}–${end}`,
              action: addAction({ ...component.source, position: { line: start - 1, column: 0 } })
            }));
            coverageGaps[action] = {
              count: component.uncovered.count,
              label: nls.localize('apex_test_results_show_uncovered', component.uncovered.count, component.name),
              ranges
            };
            copyText.set(action, `${component.name}: ${ranges.map(range => range.label).join(', ')}`);
          }
          return {
            name: component.name,
            namespace: component.namespace,
            type: component.type,
            percentage: component.percentage,
            lines: component.lines,
            uncoveredLines: component.uncovered.count,
            low: component.low,
            action,
            ...(coverageGaps[action] && { gapAction: action }),
            ...(component.tests && {
              tests: component.tests.map(test => ({ ...test, ...(testActions.get(test.name) ?? { action }) }))
            })
          };
        })
      : [];
  return { sources, copyText, coverageGaps, rows, components };
};

const resolveResultsView = (extensionUri: URI, view: vscode.WebviewView, treemap: TreemapView) => {
  const { webview, onDidDispose } = view;
  const resources = Utils.joinPath(extensionUri, 'resources', 'testResults');
  const scripts = Utils.joinPath(extensionUri, 'dist', 'webviews');
  webview.options = { enableScripts: true, localResourceRoots: [resources, scripts] };

  const runtime = getApexTestingRuntime();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const isWeb = vscode.env.uiKind === vscode.UIKind.Web;
  const panelHost = vscode.env.appName === 'Web Console' ? 'webConsole' : isWeb ? 'web' : 'desktop';
  const recordAction = (panelAction: string) => annotateRootSpan({ panelAction, panelHost });
  const failureDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    borderWidth: '0 0 0 2px',
    borderStyle: 'solid',
    borderColor: new vscode.ThemeColor('testing.message.error.badgeBorder'),
    after: {
      margin: '0 0 0 1ch',
      backgroundColor: new vscode.ThemeColor('testing.message.error.badgeBackground'),
      color: new vscode.ThemeColor('testing.message.error.badgeForeground')
    }
  });
  const marked: { editor?: vscode.TextEditor } = {};
  const clearFailure = () => {
    marked.editor?.setDecorations(failureDecoration, []);
    marked.editor = undefined;
  };
  const onDocumentEdit = vscode.workspace.onDidChangeTextDocument(event => {
    if (event.document === marked.editor?.document && event.contentChanges.length > 0) clearFailure();
  });
  const history: { orgId?: string; runs: readonly ApexTestRun[]; selected?: string } = { runs: [] };
  const display: {
    id: number;
    orgId?: string;
    run?: ApexTestRun;
    live?: LiveApexTestRun;
    key?: string;
    coverageThreshold?: number;
    performanceThresholdMs?: number;
    componentsLoaded: boolean;
    componentTestsLoaded: boolean;
    sources: ResultSource[];
    copyText: ReadonlyMap<number, string>;
    components: readonly ComponentCoverageRow[];
    opening: boolean;
    reportCopyId: number;
  } = {
    id: 0,
    sources: [],
    copyText: new Map(),
    components: [],
    componentsLoaded: false,
    componentTestsLoaded: false,
    opening: false,
    reportCopyId: 0
  };
  const post = (event: ResultsEvent) => Effect.tryPromise(() => webview.postMessage(event));
  const publishTreemap = () => {
    if (!treemap.ready || !treemap.view) return;
    const components = treemap.componentActions
      ? display.components.filter(component => treemap.componentActions?.includes(component.action))
      : display.components;
    runtime.runFork(
      postTreemap(
        treemap.view.webview,
        components,
        strings(display.coverageThreshold ?? 75, display.performanceThresholdMs ?? 5000),
        display.coverageThreshold ?? 75
      ),
      { signal }
    );
  };
  treemap.post = publishTreemap;
  treemap.request = () => runtime.runFork(postResults(false, true), { signal });
  treemap.open = action => runtime.runFork(openSource(display.id, action), { signal });
  const postResults = Effect.fn('ApexTestResults.render')(
    function* (force: boolean, requestComponents = false, includeComponentTests = false) {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const { orgId } = yield* api.v2.services.TargetOrgRef.use(SubscriptionRef.get);
      const { coverageThresholdPercent: coverageThreshold, performanceThresholdMs } = yield* getTestThresholds();
      const coverageEnabled = yield* api.v2.services.SettingsService.use(settings =>
        settings.getValueOrElse(APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE, false)
      );
      const activeOrgId = orgId?.slice(0, 15);
      const service = yield* ApexTestExecutionService;
      const { live: executions, published } = yield* SubscriptionRef.get(service.runState);
      const live = executions.filter(run => activeOrgId && run.orgId === activeOrgId);
      const serverIds = new Set(live.map(run => run.serverId));
      const runs = mergeRecentRuns(
        history.orgId === activeOrgId ? history.runs.filter(run => !serverIds.has(testRunKey(run))) : [],
        activeOrgId
          ? published.pipe(
              HashMap.get(activeOrgId),
              Option.getOrElse(() => [])
            )
          : []
      );
      const active = live.find(run => run.phase !== 'canceled' && run.phase !== 'error');
      const options = [...live.map(describeLiveRun), ...runs.map(describeRun)];
      const selected =
        history.orgId === activeOrgId && options.some(run => run.key === history.selected)
          ? history.selected
          : undefined;
      const latest = active?.id ?? options.toSorted((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0]?.key;
      const key = selected ?? latest;
      const shown = runs.find(run => (run.executionId ?? testRunKey(run)) === key);
      const shownLive = live.find(run => run.id === key);
      const hasComponents = coverageEnabled && Boolean(shown?.result.codecoverage?.length);
      const includeComponents =
        hasComponents && (requestComponents ? true : display.componentsLoaded && display.run === shown);
      const shouldIncludeComponentTests =
        includeComponents && (includeComponentTests ? true : display.componentTestsLoaded && display.run === shown);
      if (display.key !== key) clearFailure();
      const updateTable =
        force ||
        includeComponents !== display.componentsLoaded ||
        shouldIncludeComponentTests !== display.componentTestsLoaded ||
        display.key !== key ||
        display.live !== shownLive ||
        display.run?.result !== shown?.result ||
        display.coverageThreshold !== coverageThreshold ||
        display.performanceThresholdMs !== performanceThresholdMs;
      const table = updateTable
        ? buildTable(
            shown,
            shownLive,
            coverageThreshold,
            performanceThresholdMs,
            includeComponents,
            shouldIncludeComponentTests
          )
        : undefined;
      display.run = shown;
      if (table) {
        Object.assign(display, {
          id: display.id + 1,
          orgId: shown?.result.summary.orgId ?? shownLive?.result?.summary.orgId ?? shownLive?.orgId,
          live: shownLive,
          key,
          coverageThreshold,
          performanceThresholdMs,
          sources: table.sources,
          copyText: table.copyText,
          components: table.components,
          componentsLoaded: includeComponents,
          componentTestsLoaded: shouldIncludeComponentTests
        });
        publishTreemap();
      }
      yield* post({
        type: 'results',
        renderId: display.id,
        orgId: activeOrgId,
        rows: table?.rows,
        coverageGaps: table?.coverageGaps,
        components: includeComponents ? table?.components : hasComponents ? undefined : [],
        hasComponents,
        runs: [...options.filter(run => run.key === latest), ...options.filter(run => run.key !== latest)],
        selectedRun: selected === latest ? undefined : selected,
        activeRun: active && { key: active.id, label: liveStatus(active) },
        live: shownLive && {
          label: liveStatus(shownLive),
          monitoring: shownLive.finishedAt === undefined || shownLive.phase === 'finalizing',
          showProgress: shownLive.finishedAt === undefined && shownLive.phase !== 'canceling',
          error: shownLive.error,
          counts: shownLive.result && describeOutcome(shownLive.result.summary),
          ...getLiveProgress(shownLive)
        },
        hasReport: Boolean(shown?.report),
        opening: display.opening,
        strings: strings(coverageThreshold, performanceThresholdMs)
      });
    },
    Effect.catch(error => Effect.logWarning('Unable to render Apex test results', error))
  );

  const refreshRuns = Effect.fn('ApexTestResults.refreshRuns')(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const target = yield* api.v2.services.TargetOrgRef;
    const { orgId } = yield* SubscriptionRef.get(target);
    const key = orgId?.slice(0, 15);
    if (key !== history.orgId) {
      Object.assign(history, { orgId: key, runs: [], selected: undefined });
      yield* postResults(false);
    }
    const runs = key ? yield* readRecentTestRuns(key) : [];
    const current = yield* SubscriptionRef.get(target);
    if (current.orgId?.slice(0, 15) !== key) return;
    history.runs = runs;
    yield* postResults(false);
  });

  const selectRun = Effect.fn('ApexTestResults.selectRun')(function* (orgId: string, runKey: string) {
    if (orgId === history.orgId) {
      history.selected = runKey || undefined;
      yield* recordAction(runKey ? 'selectHistoricalRun' : 'selectLatestRun');
    }
    yield* postResults(false);
  });

  const reportForRender = (renderId: number) => (renderId === display.id ? display.run?.report : undefined);

  const viewReport = Effect.fn('ApexTestResults.viewReport')(function* (renderId: number) {
    const report = reportForRender(renderId);
    if (!report) return;
    yield* recordAction('viewReport');
    yield* openTestReport(report.uri, report.format).pipe(
      Effect.catch(error =>
        Effect.sync(() => {
          void vscode.window.showErrorMessage(
            nls.localize('apex_test_results_report_open_failed', getMessageFromError(error))
          );
        })
      )
    );
  });

  const copyReport = Effect.fn('ApexTestResults.copyReport')(function* (renderId: number) {
    const report = reportForRender(renderId);
    if (!report) return;
    const request = ++display.reportCopyId;
    yield* recordAction('copyReport');
    const copied = yield* Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const text = yield* api.v2.services.FsService.use(fs => fs.readFile(report.uri));
      if (request !== display.reportCopyId) return false;
      yield* Effect.tryPromise(() => vscode.env.clipboard.writeText(text));
      return true;
    }).pipe(Effect.catch(error => Effect.logWarning('Unable to copy Apex test report', error).pipe(Effect.as(false))));
    if (request === display.reportCopyId) {
      yield* post({ type: 'reportCopyResult', renderId, copied }).pipe(
        Effect.catch(error => Effect.logDebug('Unable to post the Apex report copy status', error))
      );
    }
  });

  const openThresholdSetting = Effect.fn('ApexTestResults.openThresholdSetting')(function* (setting: ThresholdSetting) {
    const key = setting === 'runtime' ? TEST_PERFORMANCE_THRESHOLD_KEY : TEST_COVERAGE_THRESHOLD_KEY;
    yield* recordAction(setting === 'runtime' ? 'openRuntimeThreshold' : 'openCoverageThreshold');
    yield* Effect.tryPromise(() =>
      vscode.commands.executeCommand('workbench.action.openSettings', `@id:${APEX_TESTING_SECTION}.${key}`)
    ).pipe(Effect.catch(error => Effect.logWarning('Unable to open Apex Testing settings', error)));
  });

  const showCoverageGaps = Effect.fn('ApexTestResults.showCoverageGaps')(function* (renderId: number, action: number) {
    if (renderId === display.id && display.copyText.has(action)) yield* recordAction('showCoverageGaps');
  });

  const copyUncovered = Effect.fn('ApexTestResults.copyUncovered')(function* (renderId: number, action: number) {
    const content = display.copyText.get(action);
    if (renderId !== display.id || content === undefined) return;
    yield* recordAction('copyUncovered');
    yield* Effect.tryPromise(() => vscode.env.clipboard.writeText(content)).pipe(
      Effect.tap(() =>
        Effect.sync(() => vscode.window.setStatusBarMessage(nls.localize('apex_test_results_uncovered_copied'), 2000))
      ),
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          yield* Effect.logWarning('Unable to copy uncovered Apex lines', error);
          void vscode.window.showErrorMessage(nls.localize('apex_test_results_copy_failed'));
        })
      )
    );
  });

  const sourceSettled = post({ type: 'sourceSettled' }).pipe(Effect.ignore);

  const openSource = Effect.fn('ApexTestResults.open')(function* (renderId: number, action: number) {
    const source = display.sources[action];
    const orgId = display.orgId;
    if (renderId !== display.id || !source || !orgId || display.opening) {
      return yield* sourceSettled;
    }
    yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        display.opening = true;
      }),
      () =>
        Effect.gen(function* () {
          yield* recordAction(sourceAction(source));
          clearFailure();
          const editor = yield* openApexTestResultSource(source, orgId, isWeb ? 'retrieve' : 'preview');
          if (source.kind !== 'failure' || renderId !== display.id) return;
          const range = editor.document.lineAt(editor.selection.active.line).range;
          const details = source.message ?? nls.localize('apex_test_failed_no_details_message');
          const summary = details.split(/\r?\n/, 1)[0];
          editor.setDecorations(failureDecoration, [
            {
              range,
              hoverMessage: new vscode.MarkdownString().appendText(details),
              renderOptions: { after: { contentText: ` ${summary} ` } }
            }
          ]);
          marked.editor = editor;
        }),
      () =>
        Effect.sync(() => {
          display.opening = false;
        }).pipe(Effect.andThen(sourceSettled))
    ).pipe(
      Effect.catchTag('UserCancellationError', () => Effect.void),
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          yield* Effect.logWarning('Unable to open Apex test result source', error);
          void vscode.window.showErrorMessage(
            nls.localize('apex_test_results_open_failed', getMessageFromError(error))
          );
        })
      )
    );
  });

  const setTreemapComponents = Effect.fn('ApexTestResults.setTreemapComponents')(function* (
    actions: readonly number[]
  ) {
    treemap.componentActions = actions;
    publishTreemap();
  });

  const openTreemap = Effect.fn('ApexTestResults.openTreemap')(function* (actions: readonly number[]) {
    if (actions.length === 0) return;
    yield* setTreemapComponents(actions);
    yield* recordAction('openCoverageTreemap');
    yield* Effect.tryPromise(() => vscode.commands.executeCommand(`${APEX_TEST_COVERAGE_TREEMAP_VIEW_ID}.focus`));
    publishTreemap();
  });

  const handleMessage = Match.type<ResultsAction>().pipe(
    Match.discriminatorsExhaustive('type')({
      ready: () => postResults(true),
      requestComponents: () =>
        Effect.gen(function* () {
          yield* postResults(false, true);
          yield* Effect.sleep('16 millis');
          yield* postResults(false, true, true);
        }),
      openTreemap: ({ actions }) => openTreemap(actions),
      filterTreemap: ({ actions }) => setTreemapComponents(actions),
      selectRun: ({ orgId, runKey }) => selectRun(orgId, runKey),
      viewReport: ({ renderId }) => viewReport(renderId),
      copyReport: ({ renderId }) => copyReport(renderId),
      openThresholdSetting: ({ setting }) => openThresholdSetting(setting),
      showCoverageGaps: ({ renderId, action }) => showCoverageGaps(renderId, action),
      copyUncovered: ({ renderId, action }) => copyUncovered(renderId, action),
      open: ({ renderId, action }) => openSource(renderId, action)
    })
  );
  const onMessage = webview.onDidReceiveMessage((input: unknown) => {
    const message = decodeMessage(input);
    if (Option.isSome(message)) runtime.runFork(handleMessage(message.value), { signal });
  });
  webview.html = webviewHtml(webview, resources, scripts);
  runtime.runFork(
    Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const target = yield* api.v2.services.TargetOrgRef;
      const { runState } = yield* ApexTestExecutionService;
      const thresholds = Stream.fromPubSub(yield* api.v2.services.SettingsChangePubSub).pipe(
        Stream.filter(
          event =>
            event.affectsConfiguration(`${APEX_TESTING_SECTION}.${TEST_COVERAGE_THRESHOLD_KEY}`) ||
            event.affectsConfiguration(`${APEX_TESTING_SECTION}.${TEST_PERFORMANCE_THRESHOLD_KEY}`) ||
            event.affectsConfiguration(`${APEX_TESTING_SECTION}.${RETRIEVE_TEST_CODE_COVERAGE}`)
        ),
        Stream.as(postResults(false))
      );
      const orgChanges = SubscriptionRef.changes(target).pipe(
        Stream.map(org => org.orgId),
        Stream.changes
      );
      const runChanges = SubscriptionRef.changes(runState).pipe(
        Stream.map(state => state.published),
        Stream.zipWithPrevious,
        Stream.map(([previous, published]) =>
          Option.isSome(previous) && previous.value !== published ? refreshRuns() : postResults(false)
        )
      );
      yield* orgChanges.pipe(
        Stream.debounce('50 millis'),
        Stream.as(refreshRuns()),
        Stream.merge(thresholds),
        Stream.merge(runChanges),
        Stream.runForEach(update => update)
      );
    }),
    { signal }
  );
  const stopTrackingVisibility = trackApexTestResultsVisibility(view, () => display.key);
  const panelViewed = Effect.void.pipe(
    Effect.withSpan('ApexTestResults.panelViewed', { root: true, attributes: { panelAction: 'viewPanel', panelHost } })
  );
  const visibility = { wasVisible: false };
  const recordVisibility = () => {
    const visible = view.visible;
    if (visible && !visibility.wasVisible) runtime.runFork(panelViewed, { signal });
    visibility.wasVisible = visible;
  };
  const visibilityListener = view.onDidChangeVisibility(recordVisibility);
  recordVisibility();
  const dispose = onDidDispose(() => {
    stopTrackingVisibility();
    lifetime.abort();
    onDocumentEdit.dispose();
    failureDecoration.dispose();
    onMessage.dispose();
    visibilityListener.dispose();
    if (treemap.post === publishTreemap) treemap.post = undefined;
    treemap.request = undefined;
    treemap.open = undefined;
    dispose.dispose();
  });
};

const resolveTreemapView = (extensionUri: URI, view: vscode.WebviewView, treemap: TreemapView) => {
  const resources = Utils.joinPath(extensionUri, 'resources', 'testResults');
  const scripts = Utils.joinPath(extensionUri, 'dist', 'webviews');
  const { webview } = view;
  webview.options = { enableScripts: true, localResourceRoots: [resources, scripts] };
  webview.html = webviewHtml(webview, resources, scripts, 'apex-coverage-treemap', 'apex-coverage-treemap.js');
  treemap.view = view;
  const messages = webview.onDidReceiveMessage((input: unknown) => {
    const message = decodeTreemapMessage(input);
    if (Option.isNone(message)) return;
    if (message.value.type === 'ready') {
      treemap.ready = true;
      treemap.request?.();
      if (!treemap.readyPostPending) {
        treemap.readyPostPending = true;
        queueMicrotask(() => {
          treemap.readyPostPending = false;
          treemap.post?.();
        });
      }
    } else {
      treemap.open?.(message.value.action);
    }
  });
  const dispose = view.onDidDispose(() => {
    messages.dispose();
    visibility.dispose();
    if (treemap.view === view) {
      treemap.view = undefined;
      treemap.ready = false;
      treemap.readyPostPending = false;
    }
    dispose.dispose();
  });
  const visibility = view.onDidChangeVisibility(() => {
    if (view.visible) treemap.post?.();
  });
};

export const registerApexTestResultsView = (extensionUri: URI) => {
  const treemap: TreemapView = { ready: false, readyPostPending: false };
  return vscode.Disposable.from(
    vscode.window.registerWebviewViewProvider(APEX_TEST_RESULTS_VIEW_ID, {
      resolveWebviewView: view => resolveResultsView(extensionUri, view, treemap)
    }),
    vscode.window.registerWebviewViewProvider(APEX_TEST_COVERAGE_TREEMAP_VIEW_ID, {
      resolveWebviewView: view => resolveTreemapView(extensionUri, view, treemap)
    })
  );
};
