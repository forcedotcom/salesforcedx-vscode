/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageEntry, CoverageGaps, ReportCopyResult, ResultsSnapshot } from './webview/resultsTypes';
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as HashMap from 'effect/HashMap';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import {
  APEX_TESTING_SECTION,
  APEX_TEST_RESULTS_VIEW_ID,
  DEFAULT_TEST_PERFORMANCE_THRESHOLD_MS,
  TEST_PERFORMANCE_THRESHOLD_KEY
} from '../constants';
import { nls } from '../messages';
import { getApexTestingRuntime } from '../services/extensionProvider';
import { openTestReport } from '../utils/testReportGenerator';
import { ApexTestExecutionService } from './apexTestExecutionService';
import { buildResultRows, coverageKey, type ResultSource } from './apexTestResultsModel';
import { openApexTestResultSource } from './apexTestResultSource';
import { trackApexTestResultsVisibility } from './apexTestResultsVisibility';
import { type ApexTestRun, readRecentTestRuns, testRunKey, testRunTimestamp } from './apexTestRunHistory';

const coverageThresholdKey = 'testCoverageThresholdPercent';
const visibleCoverageCount = 3;
const thresholdNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 21 });

const decodeMessage = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal('ready') }),
    Schema.Struct({ type: Schema.Literal('selectRun'), orgId: Schema.String, runKey: Schema.String }),
    Schema.Struct({ type: Schema.Literal('viewReport'), renderId: Schema.Int }),
    Schema.Struct({ type: Schema.Literal('copyReport'), renderId: Schema.Int }),
    Schema.Struct({ type: Schema.Literal('openThresholdSetting'), setting: Schema.Literals(['coverage', 'runtime']) }),
    Schema.Struct({ type: Schema.Literals(['open', 'copyUncovered']), renderId: Schema.Int, action: Schema.Int })
  ])
);

const webviewHtml = (webview: vscode.Webview, resources: URI, scripts: URI) => {
  const css = webview.asWebviewUri(Utils.joinPath(resources, 'results.css')).toString();
  const js = webview.asWebviewUri(Utils.joinPath(scripts, 'apex-test-results.js')).toString();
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
  <apex-test-results></apex-test-results>
</body>
</html>`;
};

const strings = (coverageThreshold: number, performanceThresholdMs: number) => ({
  empty: nls.localize('apex_test_results_empty'),
  test: nls.localize('apex_test_results_test'),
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
  uncoveredLines: nls.localize('apex_test_results_uncovered_lines'),
  copyUncovered: nls.localize('apex_test_results_copy_uncovered'),
  showFewer: nls.localize('apex_test_results_show_fewer_coverage'),
  opening: nls.localize('apex_test_results_opening'),
  recentRuns: nls.localize('apex_test_results_recent_runs'),
  latestRun: nls.localize('apex_test_results_latest_run'),
  viewReport: nls.localize('apex_test_results_view_report'),
  copyReport: nls.localize('apex_test_results_copy_report'),
  reportCopied: nls.localize('apex_test_results_report_copied'),
  reportCopyFailed: nls.localize('apex_test_results_report_copy_failed'),
  outcomes: {
    Pass: nls.localize('apex_test_results_pass'),
    Fail: nls.localize('apex_test_results_fail'),
    CompileFail: nls.localize('apex_test_results_compile_fail'),
    Skip: nls.localize('apex_test_results_skip')
  }
});

const describeRun = (run: ApexTestRun) => {
  const { failing, passing, skipped } = run.result.summary;
  const firstClass = run.result.tests[0]?.apexClass.fullName;
  return {
    key: testRunKey(run),
    timestamp: testRunTimestamp(run),
    testClass: run.result.tests.every(test => test.apexClass.fullName === firstClass) ? firstClass : undefined,
    outcome: skipped
      ? nls.localize('apex_test_results_run_outcome_with_skips', passing, failing, skipped)
      : nls.localize('apex_test_results_run_outcome', passing, failing)
  };
};

const buildTable = (run: ApexTestRun | undefined, coverageThreshold: number, performanceThresholdMs: number) => {
  const sources: ResultSource[] = [];
  const copyText = new Map<number, string>();
  const coverageGaps: Record<number, CoverageGaps> = {};
  const coverageEntries = new Map<string, CoverageEntry>();
  const addAction = (source: ResultSource) => sources.push(source) - 1;
  const rows = run
    ? buildResultRows(run.result, coverageThreshold, performanceThresholdMs).map(row => {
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
        return {
          name: row.name,
          outcome: row.outcome,
          runtime: row.runtime,
          isSlow: row.isSlow,
          message: row.message,
          action: addAction(row.source),
          failure: row.failure ? addAction(row.failure) : undefined,
          coverage: coverage.slice(0, visibleCoverageCount),
          moreCoverage: coverage.slice(visibleCoverageCount),
          moreCoverageLabel: nls.localize(
            'apex_test_results_show_more_coverage',
            coverage.length - visibleCoverageCount
          )
        };
      })
    : [];
  return { sources, copyText, coverageGaps, rows };
};

const resolveResultsView = (extensionUri: URI, view: vscode.WebviewView) => {
  const { webview, onDidDispose } = view;
  const resources = Utils.joinPath(extensionUri, 'resources', 'testResults');
  const scripts = Utils.joinPath(extensionUri, 'dist', 'webviews');
  webview.options = { enableScripts: true, localResourceRoots: [resources, scripts] };

  const runtime = getApexTestingRuntime();
  const scope = new AbortController();
  const { signal } = scope;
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
  const history: { orgId?: string; runs: readonly ApexTestRun[]; selected?: ApexTestRun } = { runs: [] };
  const display: {
    id: number;
    orgId?: string;
    run?: ApexTestRun;
    coverageThreshold?: number;
    performanceThresholdMs?: number;
    sources: ResultSource[];
    copyText: ReadonlyMap<number, string>;
    opening: boolean;
    reportCopyId: number;
  } = {
    id: 0,
    sources: [],
    copyText: new Map(),
    opening: false,
    reportCopyId: 0
  };
  const postResults = Effect.fn('ApexTestResults.render')(
    function* (force: boolean) {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const { orgId } = yield* api.v2.services.TargetOrgRef.use(SubscriptionRef.get);
      const settings = yield* api.v2.services.SettingsService;
      const coverageThreshold = yield* settings.getValueOrElse(APEX_TESTING_SECTION, coverageThresholdKey, 75);
      const performanceThresholdMs = yield* settings.getValueOrElse(
        APEX_TESTING_SECTION,
        TEST_PERFORMANCE_THRESHOLD_KEY,
        DEFAULT_TEST_PERFORMANCE_THRESHOLD_MS
      );
      const activeOrgId = orgId?.slice(0, 15);
      const runs = history.orgId === activeOrgId ? history.runs : [];
      const selected = history.orgId === activeOrgId ? history.selected : undefined;
      const shown = selected ?? runs[0];
      if (display.run && (!shown || testRunKey(shown) !== testRunKey(display.run))) clearFailure();
      const updateTable =
        force ||
        display.run !== shown ||
        display.coverageThreshold !== coverageThreshold ||
        display.performanceThresholdMs !== performanceThresholdMs;
      const table = updateTable ? buildTable(shown, coverageThreshold, performanceThresholdMs) : undefined;
      if (table) {
        Object.assign(display, {
          id: display.id + 1,
          orgId: shown?.result.summary.orgId,
          run: shown,
          coverageThreshold,
          performanceThresholdMs,
          sources: table.sources,
          copyText: table.copyText
        });
      }
      yield* Effect.promise(() =>
        webview.postMessage({
          type: 'results',
          renderId: display.id,
          orgId: activeOrgId,
          rows: table?.rows,
          coverageGaps: table?.coverageGaps,
          runs: runs.map(describeRun),
          selectedRun: selected && describeRun(selected),
          hasReport: Boolean(shown?.report),
          opening: display.opening,
          strings: strings(coverageThreshold, performanceThresholdMs)
        } satisfies ResultsSnapshot)
      );
    },
    Effect.catch(error => Effect.logWarning('Unable to render Apex test results', error))
  );

  const refreshRuns = Effect.fn('ApexTestResults.refreshRuns')(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const target = yield* api.v2.services.TargetOrgRef;
    const { orgId } = yield* SubscriptionRef.get(target);
    const key = orgId?.slice(0, 15);
    const results = yield* ApexTestExecutionService.use(service => SubscriptionRef.get(service.latestResults));
    if (key !== history.orgId) {
      Object.assign(history, { orgId: key, runs: [], selected: undefined });
      yield* postResults(false);
    }
    const runs = key ? yield* readRecentTestRuns(key, Option.getOrUndefined(HashMap.get(results, key))) : [];
    const current = yield* SubscriptionRef.get(target);
    if (current.orgId?.slice(0, 15) !== key) return;
    history.runs = runs;
    yield* postResults(false);
  });

  const copyReport = Effect.fn('ApexTestResults.copyReport')(function* (uri: URI, renderId: number) {
    const request = ++display.reportCopyId;
    const copied = yield* Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const text = yield* api.v2.services.FsService.use(fs => fs.readFile(uri));
      if (request !== display.reportCopyId) return false;
      yield* Effect.tryPromise(() => vscode.env.clipboard.writeText(text));
      return true;
    }).pipe(Effect.catch(error => Effect.logWarning('Unable to copy Apex test report', error).pipe(Effect.as(false))));
    if (request === display.reportCopyId) {
      yield* Effect.promise(() =>
        webview.postMessage({ type: 'reportCopyResult', renderId, copied } satisfies ReportCopyResult)
      );
    }
  });

  const onMessage = webview.onDidReceiveMessage((input: unknown) => {
    const decoded = decodeMessage(input);
    if (Option.isNone(decoded)) return;
    const message = decoded.value;
    if (message.type === 'ready') {
      runtime.runFork(postResults(true), { signal });
      return;
    }
    if (message.type === 'selectRun') {
      const run = history.runs.find(entry => testRunKey(entry) === message.runKey);
      if (message.orgId === history.orgId && (!message.runKey || run)) history.selected = run;
      runtime.runFork(postResults(false), { signal });
      return;
    }
    if (message.type === 'viewReport' || message.type === 'copyReport') {
      const report = display.run?.report;
      if (message.renderId !== display.id || !report) return;
      if (message.type === 'copyReport') {
        runtime.runFork(copyReport(report.uri, message.renderId), { signal });
        return;
      }
      runtime.runFork(
        openTestReport(report.uri, report.format).pipe(
          Effect.catch(error =>
            Effect.sync(
              () =>
                void vscode.window.showErrorMessage(
                  nls.localize('apex_test_results_report_open_failed', getMessageFromError(error))
                )
            )
          )
        ),
        { signal }
      );
      return;
    }
    if (message.type === 'openThresholdSetting') {
      const key = message.setting === 'runtime' ? TEST_PERFORMANCE_THRESHOLD_KEY : coverageThresholdKey;
      runtime.runFork(
        Effect.tryPromise(() =>
          vscode.commands.executeCommand('workbench.action.openSettings', `@id:${APEX_TESTING_SECTION}.${key}`)
        ).pipe(Effect.catch(error => Effect.logWarning('Unable to open Apex Testing settings', error))),
        { signal }
      );
      return;
    }
    if (message.type === 'copyUncovered') {
      const content = display.copyText.get(message.action);
      if (message.renderId !== display.id || content === undefined) return;
      runtime.runFork(
        Effect.tryPromise(() => vscode.env.clipboard.writeText(content)).pipe(
          Effect.tap(() =>
            Effect.sync(() =>
              vscode.window.setStatusBarMessage(nls.localize('apex_test_results_uncovered_copied'), 2000)
            )
          ),
          Effect.catch(error =>
            Effect.logWarning('Unable to copy uncovered Apex lines', error).pipe(
              Effect.andThen(
                Effect.sync(() => void vscode.window.showErrorMessage(nls.localize('apex_test_results_copy_failed')))
              )
            )
          )
        ),
        { signal }
      );
      return;
    }
    const source = display.sources[message.action];
    if (message.renderId !== display.id || !source || !display.orgId || display.opening) {
      void webview.postMessage({ type: 'sourceSettled' });
      return;
    }
    display.opening = true;
    clearFailure();
    runtime.runFork(
      openApexTestResultSource(source, display.orgId).pipe(
        Effect.tap(editor =>
          Effect.sync(() => {
            if (source.kind !== 'failure' || message.renderId !== display.id) return;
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
          })
        ),
        Effect.catchTag('UserCancellationError', () => Effect.void),
        Effect.catch(error =>
          Effect.logWarning('Unable to open Apex test result source', error).pipe(
            Effect.andThen(
              Effect.sync(
                () =>
                  void vscode.window.showErrorMessage(
                    nls.localize('apex_test_results_open_failed', getMessageFromError(error))
                  )
              )
            )
          )
        ),
        Effect.ensuring(
          Effect.sync(() => {
            display.opening = false;
            void webview.postMessage({ type: 'sourceSettled' });
          })
        )
      ),
      { signal }
    );
  });
  const settingsListener = vscode.workspace.onDidChangeConfiguration(event => {
    if (
      event.affectsConfiguration(`${APEX_TESTING_SECTION}.${coverageThresholdKey}`) ||
      event.affectsConfiguration(`${APEX_TESTING_SECTION}.${TEST_PERFORMANCE_THRESHOLD_KEY}`)
    ) {
      runtime.runFork(postResults(false), { signal });
    }
  });
  webview.html = webviewHtml(webview, resources, scripts);
  runtime.runFork(
    Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const target = yield* api.v2.services.TargetOrgRef;
      const { latestResults } = yield* ApexTestExecutionService;
      yield* Stream.merge(
        SubscriptionRef.changes(latestResults).pipe(Stream.map(() => undefined)),
        SubscriptionRef.changes(target).pipe(
          Stream.map(org => org.orgId),
          Stream.changes,
          Stream.map(() => undefined)
        )
      ).pipe(
        Stream.debounce('50 millis'),
        Stream.runForEach(() => refreshRuns())
      );
    }),
    { signal }
  );
  const stopTrackingVisibility = trackApexTestResultsVisibility(view);
  const dispose = onDidDispose(() => {
    stopTrackingVisibility();
    scope.abort();
    onDocumentEdit.dispose();
    failureDecoration.dispose();
    onMessage.dispose();
    settingsListener.dispose();
    dispose.dispose();
  });
};

export const registerApexTestResultsView = (extensionUri: URI) =>
  vscode.window.registerWebviewViewProvider(APEX_TEST_RESULTS_VIEW_ID, {
    resolveWebviewView: view => resolveResultsView(extensionUri, view)
  });
