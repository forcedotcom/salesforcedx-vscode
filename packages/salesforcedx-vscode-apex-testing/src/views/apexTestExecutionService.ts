/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import type { AsyncTestOptions, AsyncTestProgress, TestResult } from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined, isTagged, isUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { APEX_TESTING_SECTION, APEX_TEST_RESULTS_VIEW_ID, RETRIEVE_TEST_CODE_COVERAGE } from '../constants';
import { nls } from '../messages';
import { messages } from '../messages/i18n';
import { ApexTestRunCacheService } from '../testRunCache/apexTestRunCacheService';
import { toUserFriendlyApexTestError } from '../utils/apexTestErrorMapper';
import { DebugDispatchError, TestExecutionError, TestTempFolderError } from '../utils/apexTestExecutionErrors';
import { showRunOutcomeNotification } from '../utils/notificationHelpers';
import { getTestResultsFolder } from '../utils/pathHelpers';
import { buildTestPayload } from '../utils/payloadBuilder';
import {
  extractClassName,
  extractSuiteName,
  filterTestItemsByRequestExclude,
  gatherTests,
  getTestName,
  isClass,
  isMethod,
  isSuite,
  isSuiteClass
} from '../utils/testItemUtils';
import { type ApexTestReport, writeAndOpenTestReport } from '../utils/testReportGenerator';
import { updateTestRunResults } from '../utils/testResultProcessor';
import { readTestRunIdFile, writeTestResultJsonFile } from '../utils/testUtils';
import { isApexTestResultsVisible } from './apexTestResultsVisibility';
import { type ApexTestRun, mergeRecentRuns } from './apexTestRunHistory';
import { ApexTestTreeService, type TreeMutationContext } from './apexTestTreeService';

/** How the run profile constrains an implicit "run all" (no explicit test selection). */
export type ApexTestRunScope = 'workspace-first' | 'all-org' | 'stale-workspace' | 'stale-org';

/** Per-invocation runtime data (params, not service deps). Tree maps + suiteToClasses come from
 * ApexTestTreeService accessors; suite resolution delegates to ApexTestTreeService.resolveSuiteChildren.
 * Apex execution and file output come from the shared services API. */
export type ExecutionContext = {
  controller: vscode.TestController;
  orgOnlyTag: vscode.TestTag | undefined;
  inWorkspaceTag: vscode.TestTag | undefined;
};

/** Params for executeTests (run the resolved tests, write + claim the result, push into the live run). */
type ExecuteTestsParams = {
  outputDir: URI;
  codeCoverage: boolean;
  token: vscode.CancellationToken;
  run: vscode.TestRun;
  testsToRun: vscode.TestItem[];
  runAllTestsInOrg: boolean;
};

export type LiveApexTestRun = {
  readonly id: string;
  readonly orgId?: string;
  readonly startedAt: number;
  readonly methods: readonly string[];
  readonly scope?: string;
  readonly phase: 'submitting' | 'running' | 'canceling' | 'finalizing' | 'canceled' | 'error';
  readonly finishedAt?: number;
  readonly progress?: AsyncTestProgress;
  readonly serverId?: string;
  readonly result?: TestResult;
  readonly error?: string;
};

type StreamTestRunParams = {
  liveRun: LiveApexTestRun & { readonly openedAtStart: boolean };
  payload: AsyncTestOptions;
  codeCoverage: boolean;
  concise?: boolean;
  run: vscode.TestRun;
  testsToRun: vscode.TestItem[];
  token?: vscode.CancellationToken;
  progress?: vscode.Progress<{ increment?: number; message?: string }>;
};

const reportTestProgress = (
  progress: StreamTestRunParams['progress'],
  value: AsyncTestProgress,
  previousClassesCompleted: number
): number => {
  const completed = Math.max(previousClassesCompleted, value.classesCompleted);
  if (value.classesEnqueued > 0) {
    progress?.report({
      increment: ((completed - previousClassesCompleted) / value.classesEnqueued) * 100,
      message: nls.localize('apex_test_run_progress_message', value.status, value.classesEnqueued)
    });
  }
  return completed;
};

/** Params for runTestPipeline (debug-or-execute branch for the resolved tests). */
type RunTestPipelineParams = {
  ctx: ExecutionContext;
  request: vscode.TestRunRequest;
  token: vscode.CancellationToken;
  isDebug: boolean;
  runScope: ApexTestRunScope;
  isImplicitFullRun: boolean;
  finalTests: vscode.TestItem[];
  run: vscode.TestRun;
};

/**
 * Owns the run/debug/result-processing region extracted from ApexTestController. Owns the
 * lastProcessedResultFile Ref (Option<URI>). Cross-extension services (ChannelService/FsService) are
 * reached through the api.v2.services bridge — the apex-testing convention every service/command/watcher in
 * this package follows (see codeCoverageService, apexTestTreeService, testReportGenerator). Declaring them
 * as `.Default` deps would build a second, wrong-named channel (the runtime provides ChannelService via a
 * named ChannelServiceLayer('Apex Testing')). Still substitutable in tests by stubbing api.v2.services.
 */
const makeApexTestExecutionService = Effect.gen(function* () {
  // Streamed Test Explorer and command runs claim their file before writing; the watcher
  // reads this Ref to avoid creating a second run for those same results.
  const lastProcessedResultFile = yield* Ref.make(Option.none<URI>());
  const runState = yield* SubscriptionRef.make<{
    published: HashMap.HashMap<string, readonly ApexTestRun[]>;
    live: readonly LiveApexTestRun[];
  }>({ published: HashMap.empty(), live: [] });
  const executionSequence = yield* Ref.make(0);
  const updateLiveRuns = (update: (runs: readonly LiveApexTestRun[]) => readonly LiveApexTestRun[]) =>
    SubscriptionRef.update(runState, state => ({ ...state, live: update(state.live) }));
  const updateLiveRun = (id: string, patch: Partial<LiveApexTestRun>) =>
    updateLiveRuns(runs => runs.map(run => (run.id === id ? { ...run, ...patch } : run)));
  const formatTestOutput = Effect.fn('ApexTesting.formatTestOutput')(function* (
    result: TestResult,
    detailedCoverage: boolean,
    concise: boolean
  ) {
    if (vscode.env.appName === 'Web Console') return undefined;
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const output = yield* api.v2.services.ApexTestService.use(service =>
      service.formatHumanReport(result, { detailedCoverage, concise })
    );
    const { testsRan, passing, failing } = result.summary;
    return output || `Test execution completed. Tests ran: ${testsRan}, Passed: ${passing}, Failed: ${failing}`;
  });
  const revealResultsView = Effect.fn('ApexTestExecutionService.revealResultsView')(
    function* (phase: 'start' | 'failure', orgId?: string) {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const preference = yield* api.v2.services.SettingsService.use(settings =>
        settings.getValueOrElse<string>(APEX_TESTING_SECTION, 'openApexTestRuns', 'default')
      );
      const target = yield* api.v2.services.TargetOrgRef.use(SubscriptionRef.get);
      if (!orgId || target.orgId?.slice(0, 15) !== orgId) return false;
      const shouldOpen = Match.value(preference).pipe(
        Match.when('always', () => phase === 'start'),
        Match.when('onFailure', () => phase === 'failure'),
        Match.when('never', () => false),
        Match.orElse(() => {
          const testing = vscode.workspace.getConfiguration('testing');
          const autoOpen =
            testing.get<string>('automaticallyOpenTestResults') ?? testing.get('openTesting', 'openOnTestStart');
          return autoOpen === (phase === 'start' ? 'openOnTestStart' : 'openOnTestFailure');
        })
      );
      if (shouldOpen) {
        if (isApexTestResultsVisible()) return true;
        yield* Effect.tryPromise(() =>
          vscode.commands.executeCommand(`${APEX_TEST_RESULTS_VIEW_ID}.focus`, { preserveFocus: true })
        );
        return true;
      }
      return false;
    },
    Effect.catch(error => Effect.logWarning('Could not open the Apex Test Runs panel', error).pipe(Effect.as(false)))
  );

  const startLiveRun = Effect.fn('ApexTestExecutionService.startLiveRun')(function* (
    payload: AsyncTestOptions,
    tests: readonly vscode.TestItem[],
    token?: vscode.CancellationToken
  ) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const { orgId } = yield* api.v2.services.TargetOrgRef.use(SubscriptionRef.get);
    const startedAt = yield* Clock.currentTimeMillis;
    const sequence = yield* Ref.updateAndGet(executionSequence, n => n + 1);
    const methods = tests.filter(test => isMethod(test.id)).map(getTestName);
    const namedMethods = payload.tests?.flatMap(({ className, namespace, testMethods }) => {
      if (!className || !testMethods) return [];
      const fullName = namespace && !className.includes('.') ? `${namespace}.${className}` : className;
      return testMethods.map(method => `${fullName}.${method}`);
    });
    const scope =
      payload.testLevel === 'RunAllTestsInOrg'
        ? nls.localize('apex_test_results_all_org')
        : (payload.classNames ?? payload.suiteNames);
    const liveRun: LiveApexTestRun = {
      id: `live-${startedAt}-${sequence}`,
      orgId: orgId?.slice(0, 15),
      startedAt,
      methods: Array.from(new Set([...methods, ...(namedMethods ?? [])])),
      scope,
      phase: 'submitting'
    };
    yield* Effect.acquireRelease(
      updateLiveRuns(runs => [
        liveRun,
        ...runs.filter(run => run.orgId !== liveRun.orgId || (run.phase !== 'canceled' && run.phase !== 'error'))
      ]),
      (_, exit) =>
        Effect.gen(function* () {
          const finishedAt = yield* Clock.currentTimeMillis;
          const canceled =
            token?.isCancellationRequested === true || (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
          yield* updateLiveRuns(runs =>
            runs
              .map(
                (run): LiveApexTestRun =>
                  run.id === liveRun.id && run.phase !== 'canceled'
                    ? {
                        ...run,
                        phase: canceled ? 'canceled' : 'error',
                        finishedAt: run.finishedAt ?? finishedAt,
                        error:
                          !canceled && Exit.isFailure(exit)
                            ? exit.cause.pipe(Cause.squash, toUserFriendlyApexTestError)
                            : undefined
                      }
                    : run
              )
              .filter(
                (run, index, all) =>
                  run.finishedAt === undefined ||
                  run.phase === 'finalizing' ||
                  all.findIndex(
                    other => other.orgId === run.orgId && (other.phase === 'canceled' || other.phase === 'error')
                  ) === index
              )
          );
        })
    );
    const openedAtStart = token?.isCancellationRequested ? false : yield* revealResultsView('start', liveRun.orgId);
    return { ...liveRun, openedAtStart };
  });

  const publishResult = (result: TestResult, report?: ApexTestReport, executionId?: string) =>
    SubscriptionRef.update(runState, ({ live, published }) => {
      const key = result.summary.orgId.slice(0, 15);
      const previous = published.pipe(
        HashMap.get(key),
        Option.getOrElse(() => [])
      );
      return {
        live: executionId ? live.filter(run => run.id !== executionId) : live,
        published: HashMap.set(published, key, mergeRecentRuns(previous, [{ result, report, executionId }]))
      };
    });
  const publishCompletedResult = (liveRun: LiveApexTestRun, result: TestResult, report?: ApexTestReport) =>
    publishResult(result, report, liveRun.id);
  const clearLatestResult = (orgId: string) =>
    SubscriptionRef.update(runState, state => ({
      ...state,
      published: HashMap.remove(state.published, orgId.slice(0, 15))
    }));

  const claimResultFile = Effect.fn('ApexTestExecutionService.claimResultFile')(function* (
    result: Parameters<typeof updateTestRunResults>[0]['result'],
    outputDir: URI
  ) {
    yield* Ref.set(
      lastProcessedResultFile,
      Option.some(Utils.joinPath(outputDir, `test-result-${result.summary.testRunId ?? 'default'}.json`))
    );
  });

  // ChannelService / FsService are yielded lazily inside the methods (not in this service-constructor
  // body) so ApexTestExecutionService.Default carries no build-time requirement — the runtime layer
  // (ChannelServiceLayer('Apex Testing') + the prebuilt FsService) provides them when methods run, the
  // same lazy pattern ApexTestTreeService uses for ExtensionProviderService.

  /** Read and validate a persisted TestResult JSON file at its boundary. */
  const readTestResult = Effect.fn('ApexTestExecutionService.readTestResult')(function* (testResultUri: URI) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    return yield* api.v2.services.ApexTestService.use(service => service.readTestResult(testResultUri)).pipe(
      Effect.mapError(e => new TestExecutionError({ message: getMessageFromError(e) }))
    );
  });

  /** Test results folder for the run, failing with TestTempFolderError when no workspace can be resolved. */
  const getTempFolder = Effect.fn('ApexTestExecutionService.getTempFolder')(function* () {
    return yield* getTestResultsFolder().pipe(
      Effect.catchTags({
        NoDefaultOrgError: toTempFolderError,
        NoWorkspaceOpenError: toTempFolderError
      })
    );
  });

  /**
   * Apply a TestRun's results to the Test Explorer tree from an on-disk result file. Used by the watcher
   * (onResultFileCreate) and discovery's restore path. Creates its own detached TestRun since there is no
   * live run to attach to.
   */
  const updateTestResults = Effect.fn('ApexTestExecutionService.updateTestResults')(function* (
    ctx: ExecutionContext,
    testResultUri: URI
  ) {
    const resultContent = yield* readTestResult(testResultUri);
    yield* publishResult(resultContent);
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const settings = yield* api.v2.services.SettingsService;
    const [methodItems, classItems, suiteItems, codeCoverage, concise] = yield* Effect.all([
      ApexTestTreeService.use(service => service.getMethodItems()),
      ApexTestTreeService.use(service => service.getClassItems()),
      ApexTestTreeService.use(service => service.getSuiteItems()),
      settings.getValueOrElse(APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE, false),
      settings.getValueOrElse(APEX_TESTING_SECTION, 'test-run-concise', false)
    ]);
    const humanOutput = yield* formatTestOutput(resultContent, codeCoverage, concise);
    const run = yield* Effect.sync(() => ctx.controller.createTestRun(new vscode.TestRunRequest()));
    yield* Effect.sync(() =>
      updateTestRunResults({
        result: resultContent,
        run,
        // A restored result has no originating TestRunRequest. Include suite items so any suites already
        // expanded in the Test Explorer receive aggregate results for their placeholder class children.
        testsToRun: [...suiteItems.values()],
        methodItems,
        classItems,
        humanOutput
      })
    ).pipe(Effect.ensuring(Effect.sync(() => run.end())));
  });

  /**
   * Watcher entrypoint for external result files. Streamed runs claim their own writes so this
   * does not build a second, detached TestRun for the same results.
   */
  const onResultFileCreate = Effect.fn('ApexTestExecutionService.onResultFileCreate')(function* (
    ctx: ExecutionContext,
    apexTestDir: URI,
    testResultUri: URI
  ) {
    const testRunId = yield* readTestRunIdFile(apexTestDir);
    const expectedResultUri = Utils.joinPath(apexTestDir, `test-result-${testRunId ?? 'default'}.json`);
    if (testResultUri.toString() !== expectedResultUri.toString()) {
      return;
    }
    const last = yield* Ref.get(lastProcessedResultFile);
    const alreadyProcessed = Option.match(last, {
      onNone: () => false,
      onSome: uri => uri.toString() === testResultUri.toString()
    });
    if (alreadyProcessed) {
      return;
    }
    yield* Ref.set(lastProcessedResultFile, Option.some(testResultUri));
    yield* updateTestResults(ctx, testResultUri);
  });

  /** Shared live Test Explorer updates for commands and run profiles. Cancellation closes the server-run scope. */
  const streamTestRun = Effect.fn('ApexTestExecutionService.streamTestRun')(function* ({
    liveRun,
    payload,
    codeCoverage,
    concise = false,
    run,
    testsToRun,
    token,
    progress
  }: StreamTestRunParams) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const testService = yield* api.v2.services.ApexTestService;
    const [methodItems, classItems] = yield* Effect.all([
      ApexTestTreeService.use(service => service.getMethodItems()),
      ApexTestTreeService.use(service => service.getClassItems())
    ]);
    const previousClassesCompleted = yield* Ref.make(0);
    const cancelled = Effect.callback<never>(resume => {
      const tokens = token ? [run.token, token] : [run.token];
      const subscriptions = tokens.map(cancellationToken =>
        cancellationToken.onCancellationRequested(() => resume(Effect.interrupt))
      );
      if (tokens.some(cancellationToken => cancellationToken.isCancellationRequested)) resume(Effect.interrupt);
      return Effect.sync(() => subscriptions.forEach(subscription => subscription.dispose()));
    });
    return yield* Effect.scoped(
      testService.runTestAsynchronous(payload, codeCoverage).pipe(
        Effect.tap(execution => updateLiveRun(liveRun.id, { phase: 'running', serverId: execution.id })),
        Effect.flatMap(execution =>
          execution.stream.pipe(
            Stream.tap(event =>
              Effect.gen(function* () {
                if (isTagged('Progress')(event)) {
                  const { status, classesCompleted, classesEnqueued } = event;
                  yield* updateLiveRun(liveRun.id, {
                    progress: { _tag: 'Progress', status, classesCompleted, classesEnqueued },
                    result: event.snapshot
                  });
                  yield* Ref.update(previousClassesCompleted, previous =>
                    reportTestProgress(progress, event, previous)
                  );
                } else {
                  const finishedAt = yield* Clock.currentTimeMillis;
                  const aborted = event.result.status === 'Aborted';
                  yield* updateLiveRun(liveRun.id, {
                    phase: aborted ? 'canceled' : 'finalizing',
                    finishedAt,
                    result: event.snapshot
                  });
                  if (!aborted && !liveRun.openedAtStart && event.snapshot.summary.failing > 0) {
                    yield* revealResultsView('failure', liveRun.orgId);
                  }
                }
                // Clear stale descriptions before VS Code snapshots them in run.passed().
                yield* ApexTestTreeService.use(service =>
                  service.clearStaleTags([
                    ...(isTagged('Result')(event) ? testsToRun : []),
                    ...event.snapshot.tests.map(test => methodItems.get(test.fullName)).filter(isNotUndefined)
                  ])
                );
                const provisional = isTagged('Progress')(event);
                const humanOutput = provisional
                  ? undefined
                  : yield* formatTestOutput(event.snapshot, codeCoverage, concise);
                yield* Effect.sync(() =>
                  updateTestRunResults({
                    result: event.snapshot,
                    run,
                    testsToRun,
                    methodItems,
                    classItems,
                    provisional,
                    humanOutput
                  })
                );
              })
            ),
            Stream.runLast
          )
        ),
        Effect.raceFirst(cancelled),
        Effect.onInterrupt(() => updateLiveRun(liveRun.id, { phase: 'canceling' })),
        Effect.flatMap(last => {
          const terminal = Option.getOrUndefined(last);
          if (terminal?._tag !== 'Result') return Effect.undefined;
          return terminal.result.status === 'Aborted' ? Effect.interrupt : Effect.succeed(terminal.snapshot);
        })
      )
    );
  });

  /**
   * Run the selected tests asynchronously, write + claim the result file (so the watcher skips it), open
   * the report, clear stale tags, and push results into the live TestRun. Emits the `Ended …` channel
   * sentinel on success so e2e can gate run completion (run path only; debug emits no sentinel).
   */
  const executeTests = Effect.fn('ApexTestExecutionService.executeTests')(function* ({
    outputDir,
    codeCoverage,
    token,
    run,
    testsToRun,
    runAllTestsInOrg
  }: ExecuteTestsParams) {
    if (token.isCancellationRequested) return;
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const { payload, hasSuite, hasClass } = runAllTestsInOrg
      ? {
          payload: { testLevel: 'RunAllTestsInOrg' as const, skipCodeCoverage: !codeCoverage },
          hasSuite: false,
          hasClass: false
        }
      : yield* buildTestPayload(testsToRun, codeCoverage);

    const liveRun = yield* startLiveRun(payload, runAllTestsInOrg ? [] : testsToRun, token);
    const result = yield* streamTestRun({ liveRun, payload, codeCoverage, run, testsToRun, token }).pipe(
      Effect.mapError(e => new TestExecutionError({ message: toUserFriendlyApexTestError(e) }))
    );

    if (token.isCancellationRequested || isUndefined(result)) {
      return;
    }

    // Write JSON result file and claim it as processed so the watcher's onResultFileCreate skips it and
    // does not build a second, detached TestRun for these same results (which would evict the shared
    // Run-All group to "older results"; see W-… history in the shell). Non-fatal: a write failure logs
    // and the run continues (report + result push still happen), matching the legacy console.error path.
    yield* claimResultFile(result, outputDir);
    yield* writeTestResultJsonFile(result, outputDir, codeCoverage).pipe(
      Effect.catchTag(['FileOutputError', 'PartialResultFilesError'], error =>
        Effect.logError('Failed to write JSON test result file', { error })
      )
    );

    // Generate and open the report (non-fatal: log + continue on failure).
    const reportSettings = yield* api.v2.services.SettingsService;
    const outputFormat = yield* reportSettings.getValueOrElse<'markdown' | 'text'>(
      APEX_TESTING_SECTION,
      'outputFormat',
      'markdown'
    );
    const sortOrder = yield* reportSettings.getValueOrElse<'runtime' | 'coverage' | 'severity'>(
      APEX_TESTING_SECTION,
      'testSortOrder',
      'runtime'
    );
    const reportUri = yield* writeAndOpenTestReport(result, outputDir, outputFormat, codeCoverage, sortOrder).pipe(
      Effect.tap(() => Effect.annotateCurrentSpan({ outputFormat, trigger: 'testExplorer' })),
      Effect.withSpan('apexTestReportGenerated'),
      // Report generation is best-effort; recover failures AND defects (e.g. a transformer throwing
      // synchronously) so a broken report never fails the test run, matching the legacy try/catch.
      Effect.catchCause(cause =>
        Effect.logError('Failed to generate test report', { cause }).pipe(Effect.as(undefined))
      )
    );

    yield* publishCompletedResult(liveRun, result, reportUri ? { uri: reportUri, format: outputFormat } : undefined);
    const totalCount = result.summary.testsRan ?? 0;
    const command: ProgressAndSuccessCommandKey = messages.apex_test_run_text;
    const executionName = hasSuite
      ? nls.localize('apex_test_suite_run_text')
      : hasClass
        ? nls.localize('apex_test_class_run_text')
        : nls.localize('apex_test_run_text');
    // Sentinel (run path only): e2e gates run completion on `Ended SFDX: Run Apex Tests`. Uses the
    // ambient 'Apex Testing' ChannelService (api.v2.services), same channel the run-command files emit to.
    const channelService = yield* api.v2.services.ChannelService;
    yield* channelService.appendToChannel(`Ended ${executionName}`);
    if (totalCount > 0) {
      yield* showRunOutcomeNotification(command, executionName, result, reportUri, outputFormat, liveRun.id);
    }
  }, Effect.scoped);

  /**
   * Debug the selected tests by delegating to the replay-debugger commands. Org-only tests cannot be
   * debugged (errored + notified). No channel sentinel (debug delegates async to the replay-debugger).
   */
  const debugTests = Effect.fn('ApexTestExecutionService.debugTests')(function* (
    ctx: ExecutionContext,
    testsToRun: vscode.TestItem[],
    run: vscode.TestRun
  ) {
    const orgOnlyTag = ctx.orgOnlyTag;
    const orgOnlyTests = orgOnlyTag ? testsToRun.filter(test => test.tags?.includes(orgOnlyTag)) : [];
    if (orgOnlyTests.length > 0) {
      const errorMessage = nls.localize('apex_test_debug_org_only_warning_message');
      yield* Effect.sync(() => {
        orgOnlyTests.forEach(test => run.errored(test, new vscode.TestMessage(errorMessage)));
        void vscode.window.showErrorMessage(errorMessage);
      });
    }
    const testsToDebug = orgOnlyTag ? testsToRun.filter(test => !test.tags?.includes(orgOnlyTag)) : testsToRun;
    if (testsToDebug.length === 0) {
      return;
    }

    // Accumulators built by the partition loop and consumed by the batch dispatch. concurrency:1 keeps
    // className-less method dispatches serviced one session at a time and makes the mutable-collection
    // writes safe.
    const classIdsToDebug = new Set<string>();
    const methodsToDebug = new Map<string, Set<string>>();

    // Dispatch one replay-debugger command; map rejection to the E channel (never the raw value) then
    // recover in place so the failure never escapes the debug path.
    const dispatchDebug = (command: string, args: unknown, recover: (err: DebugDispatchError) => void) =>
      Effect.tryPromise({
        try: () => vscode.commands.executeCommand(command, args),
        catch: error => new DebugDispatchError({ message: toUserFriendlyApexTestError(error) })
      }).pipe(Effect.catchTag('DebugDispatchError', err => Effect.sync(() => recover(err))));

    // Partition selections into class-level and method-level debug; className-less methods and suites are
    // handled inline (dispatch / not-supported error).
    yield* Effect.forEach(
      testsToDebug,
      test => {
        if (isMethod(test.id)) {
          const testName = getTestName(test);
          const className = extractClassName(test.id);
          return className
            ? Effect.sync(() => {
                const existingMethods = methodsToDebug.get(className) ?? new Set<string>();
                existingMethods.add(testName);
                methodsToDebug.set(className, existingMethods);
              })
            : dispatchDebug('sf.test.view.debugSingleTest', { name: testName }, err =>
                run.errored(test, new vscode.TestMessage(nls.localize('apex_test_debug_failed_message', err.message)))
              );
        }
        if (isClass(test.id)) {
          return Effect.sync(() => void classIdsToDebug.add(getTestName(test)));
        }
        if (isSuite(test.id)) {
          return Effect.sync(() =>
            run.errored(test, new vscode.TestMessage(nls.localize('apex_test_suite_debug_not_supported_message')))
          );
        }
        return Effect.void;
      },
      { concurrency: 1, discard: true }
    );

    // One batch for every class and method (skipping methods of classes already debugged at class level), so
    // the replay debugger runs them all, replays one log, and shows one notification for the selection.
    const classNames = [...classIdsToDebug];
    const methodNames = [...methodsToDebug]
      .filter(([className]) => !classIdsToDebug.has(className))
      .flatMap(([, methods]) => [...methods]);
    if (classNames.length === 0 && methodNames.length === 0) {
      return;
    }
    // On failure mark every selected test the batch covered errored.
    yield* dispatchDebug('sf.test.view.debugTests', { classNames, methodNames }, err =>
      testsToDebug
        .filter(test => isClass(test.id) || (isMethod(test.id) && extractClassName(test.id) !== undefined))
        .forEach(test =>
          run.errored(test, new vscode.TestMessage(nls.localize('apex_test_debug_failed_message', err.message)))
        )
    );
  });

  /**
   * Cache single class/method selections so Re-Run Last Class/Method surfaces (esp. web, no code lenses).
   * Detect from the RAW request.include before suite resolution/expansion. Run-profile only (not Debug).
   * Best-effort: failures are logged then ignored so they never fail the run.
   */
  const cacheSingleSelection = Effect.fn('ApexTestExecutionService.cacheSingleSelection')(function* (
    request: vscode.TestRunRequest,
    isDebug: boolean
  ) {
    const single = request.include?.length === 1 ? request.include[0] : undefined;
    if (isDebug || !single) {
      return;
    }
    yield* Match.value(single.id).pipe(
      Match.when(
        id => isClass(id) || isSuiteClass(id),
        () => ApexTestRunCacheService.use(service => service.setCachedClassTestParam(getTestName(single)))
      ),
      Match.when(isMethod, () =>
        ApexTestRunCacheService.use(service => service.setCachedMethodTestParam(getTestName(single)))
      ),
      Match.orElse(() => Effect.void),
      Effect.tapError(error => Effect.logWarning('apex test re-run cache set failed', { error })),
      Effect.ignore
    );
  });

  /**
   * Debug-or-execute branch for the resolved tests, with per-error run.errored mapping and run.end in
   * ensuring. Named so it carries its own span (vs an inline Effect.gen) for the debug/execute work.
   */
  const runTestPipeline = Effect.fn('ApexTestExecutionService.runTestPipeline')(function* ({
    ctx,
    request,
    token,
    isDebug,
    runScope,
    isImplicitFullRun,
    finalTests,
    run
  }: RunTestPipelineParams) {
    yield* Effect.gen(function* () {
      yield* Effect.annotateCurrentSpan({
        trigger: 'testController',
        isDebug: String(isDebug),
        testsRan: finalTests.length
      });
      if (isDebug) {
        yield* debugTests(ctx, finalTests, run);
      } else {
        const tmpFolder = yield* getTempFolder();
        const api = yield* (yield* ExtensionProviderService).getServicesApi;
        const settings = yield* api.v2.services.SettingsService;
        const codeCoverage = yield* settings.getValueOrElse(APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE, false);
        const runAllTestsInOrg =
          runScope === 'all-org' && isImplicitFullRun && (!request.exclude || request.exclude.length === 0);
        yield* executeTests({
          outputDir: tmpFolder,
          codeCoverage,
          token,
          run,
          testsToRun: finalTests,
          runAllTestsInOrg
        });
      }
    }).pipe(Effect.withSpan('apexTestRun'));
  });

  /**
   * Run-profile callback body: gather the requested tests, narrow per run scope (workspace-first /
   * all-org / stale-*), expand suites, then either debug or execute. Errors from the execution pipeline
   * are surfaced per test item (run.errored) so the run always ends cleanly.
   */
  const runTests = Effect.fn('ApexTestExecutionService.runTests')(function* (
    ctx: ExecutionContext,
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    isDebug: boolean,
    runScope: ApexTestRunScope
  ) {
    const suiteItems = yield* ApexTestTreeService.use(service => service.getSuiteItems());
    const methodItems = yield* ApexTestTreeService.use(service => service.getMethodItems());
    // Live Ref-backed Map: resolveSuiteChildren mutates it in place, so this snapshot stays current.
    const suiteToClasses = yield* ApexTestTreeService.use(service => service.getSuiteToClasses());
    const run = yield* Effect.sync(() => ctx.controller.createTestRun(request));

    yield* cacheSingleSelection(request, isDebug);

    const gatheredTests = gatherTests(request, ctx.controller.items, suiteItems);

    // Implicit full run (no explicit selection): restrict to in-workspace tests for the default profiles.
    const isImplicitFullRun = !request.include?.length;

    // Explicit multi-select of a mix of suites and individual tests/classes silently dropped the suites
    // downstream (buildTestPayload only builds a suite payload when the selection is suites-only). Reject
    // the whole run up front instead of executing a partial, confusing subset.
    if (
      !isImplicitFullRun &&
      gatheredTests.some(test => isSuite(test.id)) &&
      gatheredTests.some(test => !isSuite(test.id))
    ) {
      const message = nls.localize('apex_test_mixed_selection_not_supported_message');
      yield* Effect.sync(() => {
        gatheredTests.forEach(test => run.errored(test, new vscode.TestMessage(message)));
        void vscode.window.showErrorMessage(message);
        run.end();
      });
      return;
    }

    const inWorkspaceTag = ctx.inWorkspaceTag;
    const workspaceScopedTests =
      runScope === 'workspace-first' && isImplicitFullRun && inWorkspaceTag
        ? gatheredTests.filter(test => test.tags?.includes(inWorkspaceTag))
        : gatheredTests;

    // Stale profiles: expand all items to methods, keep only those with stale + matching location tag.
    const staleScopedTests =
      runScope === 'stale-workspace' || runScope === 'stale-org'
        ? narrowToStaleMethods(
            workspaceScopedTests,
            methodItems,
            suiteToClasses,
            runScope === 'stale-workspace' ? 'in-workspace' : 'org-only'
          )
        : workspaceScopedTests;

    // Resolve any suite in testsToRun so we have class data (for empty-suite check and expansion).
    yield* resolveUnloadedSuites(staleScopedTests, ctx);

    // Expand suites to their methods when running all tests (so multiple suites can run via method names).
    const expandedTests = isImplicitFullRun
      ? yield* ApexTestTreeService.use(service => service.getClassItems()).pipe(
          Effect.flatMap(classItems => expandSuitesToMethods(staleScopedTests, ctx, suiteToClasses, classItems))
        )
      : staleScopedTests;

    // Suite expansion pulls methods from live class items and can reintroduce filter-hidden tests.
    const nonExcludedTests = filterTestItemsByRequestExclude(expandedTests, request.exclude);

    // Check for empty test suites and surface a clear error.
    const emptySuiteItems = nonExcludedTests.filter(
      test => isSuite(test.id) && (suiteToClasses.get(extractSuiteName(test.id) ?? '')?.size ?? 0) === 0
    );
    if (emptySuiteItems.length > 0) {
      const emptySuiteNames = emptySuiteItems.map(test => extractSuiteName(test.id)).filter((n): n is string => !!n);
      yield* Effect.sync(() => {
        emptySuiteItems.forEach(suiteItem =>
          run.errored(suiteItem, new vscode.TestMessage(nls.localize('apex_test_suite_empty_message')))
        );
        void vscode.window.showErrorMessage(
          nls.localize('apex_test_suite_empty_message_notification', emptySuiteNames.join(', '))
        );
      });
    }

    // Drop the empty suites flagged above (no-op when none were found).
    const finalTests = nonExcludedTests.filter(test => !emptySuiteItems.includes(test));

    if (finalTests.length === 0) {
      yield* Effect.sync(() => run.end());
      return;
    }

    yield* Effect.sync(() => {
      finalTests.forEach(test => run.started(test));
    });

    yield* runTestPipeline({ ctx, request, token, isDebug, runScope, isImplicitFullRun, finalTests, run }).pipe(
      Effect.catchTags({
        PayloadBuildError: e => erroredAll(run, finalTests, e.message),
        SuiteNameUnresolvedError: e => erroredAll(run, finalTests, e.message),
        TestTempFolderError: e => erroredAll(run, finalTests, e.message),
        TestExecutionError: e => erroredAll(run, finalTests, e.message)
      }),
      Effect.ensuring(Effect.sync(() => run.end()))
    );
  });

  return {
    lastProcessedResultFile,
    claimResultFile,
    startLiveRun,
    runState,
    streamTestRun,
    updateTestResults,
    publishCompletedResult,
    clearLatestResult,
    onResultFileCreate,
    executeTests,
    debugTests,
    runTests
  };
});

export class ApexTestExecutionService extends Context.Service<
  ApexTestExecutionService,
  Effect.Success<typeof makeApexTestExecutionService>
>()('ApexTestExecutionService') {
  public static readonly layer = Layer.effect(ApexTestExecutionService, makeApexTestExecutionService);
}

/**
 * Mark every test in the run as errored with the failure message (run-pipeline failure surface).
 * Messages arrive already user-friendly: TestExecutionError carries toUserFriendlyApexTestError output,
 * the others carry localized nls strings.
 */
/** Map either workspace-resolution failure to the single user-facing "can't determine workspace" error. */
const toTempFolderError = () => new TestTempFolderError({ message: nls.localize('cannot_determine_workspace') });

const erroredAll = (run: vscode.TestRun, tests: vscode.TestItem[], message: string) =>
  Effect.sync(() => {
    tests.forEach(test => run.errored(test, new vscode.TestMessage(message)));
  });

/** Class names a selected item covers: itself for a class, its member classes for a suite, none for a method. */
const coveredClassNames = (test: vscode.TestItem, suiteToClasses: Map<string, Set<string>>): string[] => {
  if (isClass(test.id)) {
    const cn = extractClassName(test.id);
    return cn ? [cn] : [];
  }
  if (isSuite(test.id)) {
    const suiteName = extractSuiteName(test.id);
    const suiteClasses = suiteName ? suiteToClasses.get(suiteName) : undefined;
    return suiteClasses ? [...suiteClasses] : [];
  }
  return [];
};

/**
 * Stale-profile narrowing (pure): expand each selection to its methods and keep only those that are both
 * stale and match the profile's location tag ('in-workspace' for stale-workspace, 'org-only' for stale-org).
 */
const narrowToStaleMethods = (
  testsToRun: vscode.TestItem[],
  methodItems: Map<string, vscode.TestItem>,
  suiteToClasses: Map<string, Set<string>>,
  requiredLocationTag: 'in-workspace' | 'org-only'
): vscode.TestItem[] => {
  const isStaleAndMatchesLocation = (item: vscode.TestItem): boolean =>
    !!(item.tags?.some(t => t.id === 'stale') && item.tags?.some(t => t.id === requiredLocationTag));
  const methodEntries = [...methodItems];
  return testsToRun.flatMap(test =>
    isMethod(test.id)
      ? isStaleAndMatchesLocation(test)
        ? [test]
        : []
      : coveredClassNames(test, suiteToClasses).flatMap(className => {
          const classPrefix = `${className}.`;
          return methodEntries.flatMap(([methodId, methodItem]) =>
            methodId.startsWith(classPrefix) && isStaleAndMatchesLocation(methodItem) ? [methodItem] : []
          );
        })
  );
};

/** TreeMutationContext for suite resolution (controller + tags; no staleTag/suiteTag needed). */
const toTreeMutationContext = (ctx: ExecutionContext): TreeMutationContext => ({
  controller: ctx.controller,
  suiteTag: undefined,
  orgOnlyTag: ctx.orgOnlyTag,
  inWorkspaceTag: ctx.inWorkspaceTag,
  staleTag: undefined
});

/** Resolve one suite via the tree service, logging (non-fatal) any ResolveSuiteChildrenError so a failed
 * suite passes through unresolved rather than failing the whole run (the empty-suite check handles it). */
const resolveSuiteChildrenBestEffort = Effect.fn('ApexTestExecutionService.resolveSuiteChildrenBestEffort')(function* (
  ctx: ExecutionContext,
  test: vscode.TestItem
) {
  yield* ApexTestTreeService.use(service => service.resolveSuiteChildren(toTreeMutationContext(ctx), test)).pipe(
    Effect.catchTag('ResolveSuiteChildrenError', error =>
      Effect.logWarning('Failed to resolve suite children (non-fatal)', { error })
    )
  );
});

/** Resolve any suite in the list whose children haven't been loaded yet (needed for empty-suite + expansion). */
const resolveUnloadedSuites = Effect.fn('ApexTestExecutionService.resolveUnloadedSuites')(function* (
  testsToRun: vscode.TestItem[],
  ctx: ExecutionContext
) {
  yield* Effect.forEach(
    testsToRun,
    test =>
      isSuite(test.id) && extractSuiteName(test.id) && test.children.size === 0
        ? resolveSuiteChildrenBestEffort(ctx, test)
        : Effect.void,
    { concurrency: 1, discard: true }
  );
});

/**
 * Expand suites to their member methods (implicit full run only) so multiple suites can run via method
 * names. Non-suite items and unresolvable suites pass through unchanged.
 */
const expandSuitesToMethods = Effect.fn('ApexTestExecutionService.expandSuitesToMethods')(function* (
  testsToRun: vscode.TestItem[],
  ctx: ExecutionContext,
  suiteToClasses: Map<string, Set<string>>,
  classItems: Map<string, vscode.TestItem>
) {
  const expandedNested = yield* Effect.forEach(
    testsToRun,
    test =>
      Effect.gen(function* () {
        const suiteName = isSuite(test.id) ? extractSuiteName(test.id) : undefined;
        if (!suiteName) {
          return [test];
        }
        if (test.children.size === 0) {
          yield* resolveSuiteChildrenBestEffort(ctx, test);
        }
        const classNames = suiteToClasses.get(suiteName);
        return classNames && classNames.size > 0
          ? [...classNames].flatMap(className => {
              const classItem = classItems.get(className);
              return classItem ? Array.from(classItem.children, ([, item]) => item) : [];
            })
          : [test];
      }),
    { concurrency: 1 }
  );
  return expandedNested.flat();
});
