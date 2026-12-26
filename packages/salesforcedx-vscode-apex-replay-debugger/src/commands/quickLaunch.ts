/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, getExtensionScope } from '@salesforce/effect-ext-utils';
import type { NotificationModeService } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { checkpointService, sfCreateCheckpointsCommand } from '../breakpoints/checkpointService';
import { DEBUGGER_TYPE } from '../debuggerConstants';
import { nls } from '../messages';
import { ensureTraceFlagsForCurrentUser } from '../services/ensureTraceFlags';
import { type ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import { retrieveTestCodeCoverage } from '../utils/settings';
import { launchFromLogFile } from './launchFromLogFile';

const COMMAND: ProgressAndSuccessCommandKey = 'Debug Apex Test Class';

class DebugTestError extends Schema.TaggedError<DebugTestError>()('DebugTestError', {
  message: Schema.String
}) {}

/** Report defects at the VS Code command or background replay boundary. */
export const reportDebugTestDefects = Effect.catchDefect((defect: unknown) =>
  Effect.sync(() => void vscode.window.showErrorMessage(nls.localize('debug_test_failed', String(defect))))
);

/** Terminal toast for a debug batch: a "completed with failing tests" error when any test failed, otherwise
 * success. Shown after the replay debugger launches, which it does either way: a failing test is usually why
 * you're debugging it. */
export const showDebugTestOutcome = (notificationMode: NotificationModeService['Service'], failing: number) =>
  failing > 0
    ? Effect.sync(
        () => void vscode.window.showErrorMessage(nls.localize('debug_test_completed_with_failures_message', failing))
      )
    : notificationMode.showSuccessNotification(COMMAND, nls.localize('debug_test_success'), false);

/** One synchronous test run: a whole class, or the listed methods of it. A sync run takes a single class, and
 * all its tests share one debug log. */
type DebugTarget = { className: string; methodNames?: readonly string[] };

/** Split a `Class.method` or `ns.Class.method` test name into its class and method. */
const parseMethodName = (name: string) => {
  const [methodName, className, namespace] = name.split('.').toReversed();
  return { className: namespace ? `${namespace}.${className}` : className, methodName };
};

/**
 * One target per class, so each class runs once and writes one log (as the class code lens does): whole classes
 * first, then each remaining class with its selected methods. Methods of a class selected whole are covered by it.
 */
export const toDebugTargets = (classNames: readonly string[], methodNames: readonly string[]): DebugTarget[] => [
  ...classNames.map(className => ({ className })),
  ...Object.entries(
    Arr.groupBy(
      methodNames.map(parseMethodName).filter(({ className }) => !classNames.includes(className)),
      ({ className }) => className
    )
  ).map(([className, methods]) => ({ className, methodNames: methods.map(({ methodName }) => methodName) }))
];

/** A downloaded debug log, labelled with the class it came from for the replay progress message. */
type ReplayLog = { label: string; logPath: string };

export const runSyncTests = Effect.fn('ApexReplayDebugger.runSyncTests')(function* (
  { className, methodNames }: DebugTarget,
  retrieveCodeCoverage: boolean,
  outputDir: URI
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  // Comma-separated methods of one class build a single-class payload
  const tests = methodNames?.map(methodName => `${className}.${methodName}`).join(',');
  const apexTestService = yield* api.v2.services.ApexTestService;
  const result = yield* apexTestService
    .buildSyncPayload({
      testLevel: 'RunSpecifiedTests',
      ...(isNotUndefined(tests) && { tests }),
      ...(!tests && { classNames: className }),
      skipCodeCoverage: !retrieveCodeCoverage
    })
    .pipe(Effect.flatMap(payload => apexTestService.runTestSynchronous(payload, true)));
  yield* apexTestService.writeResultFiles(
    result,
    outputDir,
    { resultFormats: ['json'] },
    { codeCoverage: retrieveCodeCoverage }
  );
  return { label: className, result };
});

type SyncTestRun = Effect.Success<ReturnType<typeof runSyncTests>>;

const disposeAll = (disposables: readonly vscode.Disposable[]): void => {
  disposables.forEach(disposable => void disposable.dispose());
};

/** Resolve once no debug session is active (or `token` is cancelled). launchFromLogFile skips launching while a
 * session is active, and VS Code may still report the previous replay as active when its terminate event fires. */
const awaitNoActiveSession = (token: vscode.CancellationToken) =>
  Effect.callback<void>(resume => {
    if (!vscode.debug.activeDebugSession || token.isCancellationRequested) {
      resume(Effect.void);
      return;
    }
    const listeners: vscode.Disposable[] = [];
    const settle = () => {
      disposeAll(listeners);
      resume(Effect.void);
    };
    listeners.push(
      vscode.debug.onDidChangeActiveDebugSession(session => {
        if (!session) settle();
      }),
      token.onCancellationRequested(settle)
    );
    return Effect.sync(() => disposeAll(listeners));
  });

/**
 * Start a replay session for `logPath` and resolve once it terminates, or right away when no session started.
 * Stops waiting when `token` is cancelled; the open session keeps running.
 */
const launchAndAwaitEnd = Effect.fn('ApexReplayDebugger.launchAndAwaitEnd')(function* (
  logPath: string,
  token: vscode.CancellationToken
) {
  const ended = yield* Deferred.make<void>();
  const end = () => Deferred.doneUnsafe(ended, Exit.void);
  // Subscribe before launching: a log that hits no breakpoint can end its session immediately
  yield* Effect.acquireRelease(
    Effect.sync(() => [
      vscode.debug.onDidTerminateDebugSession(session => {
        if (session.type === DEBUGGER_TYPE) end();
      }),
      token.onCancellationRequested(end)
    ]),
    listeners => Effect.sync(() => disposeAll(listeners))
  );
  if (yield* launchFromLogFile(logPath, false)) {
    yield* Deferred.await(ended);
  }
}, Effect.scoped);

/**
 * Replay each log in turn, starting the next only when the previous session ends, so every selected test gets
 * debugged. Notification progress regardless of the user's mode: only a notification shows the Cancel button,
 * which stops before the next log.
 */
export const replayInOrder = (logs: readonly ReplayLog[]) =>
  Effect.gen(function* () {
    const prompt = yield* (yield* (yield* ExtensionProviderService).getServicesApi).v2.services.PromptService;
    return yield* prompt.withProgressReporting(nls.localize('debug_test_replay_progress_title'), {
      location: vscode.ProgressLocation.Notification,
      cancellable: true,
      interruptOnCancel: false
    })((progress, token) =>
      Effect.forEach(
        logs,
        ({ label, logPath }, index) =>
          token.isCancellationRequested
            ? Effect.void
            : Effect.sync(() =>
                progress.report({
                  message: nls.localize('debug_test_replay_progress_message', index + 1, logs.length, label)
                })
              ).pipe(
                Effect.andThen(awaitNoActiveSession(token)),
                Effect.andThen(
                  Effect.suspend(() =>
                    token.isCancellationRequested ? Effect.void : launchAndAwaitEnd(logPath, token)
                  )
                )
              ),
        { concurrency: 1, discard: true }
      )
    );
  }).pipe(reportDebugTestDefects);

const downloadReplayLogs = Effect.fn('ApexReplayDebugger.downloadReplayLogs')(function* (
  syncRuns: readonly SyncTestRun[]
) {
  const runsWithResults = syncRuns.filter(({ result }) => result.tests.length > 0);
  if (runsWithResults.length === 0) {
    void vscode.window.showErrorMessage(nls.localize('debug_test_no_results_found'));
    return [];
  }
  // A synchronous run writes one log, shared by every test in it
  const runsWithLogs = runsWithResults.flatMap(({ label, result }) => {
    const logId = result.tests[0].apexLogId;
    return logId ? [{ label, logId }] : [];
  });
  if (runsWithLogs.length === 0) {
    void vscode.window.showErrorMessage(nls.localize('debug_test_no_debug_log'));
    return [];
  }

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const debugLogsFolder = yield* api.v2.services.ProjectService.use(service => service.getDebugLogsFolder());
  const fsService = yield* api.v2.services.FsService;
  const apexLogService = yield* api.v2.services.ApexLogService;
  yield* fsService.createDirectory(debugLogsFolder);
  return yield* Effect.forEach(
    runsWithLogs,
    ({ label, logId }) => {
      const logUri = Utils.joinPath(debugLogsFolder, `${logId}.log`);
      return apexLogService.getLogBody(logId).pipe(
        Effect.flatMap(body => fsService.writeFile(logUri, body)),
        Effect.as({ label, logPath: logUri.fsPath })
      );
    },
    { concurrency: 'unbounded' }
  );
});

/** Replay the logs saved for this batch and notify the user of the overall test outcome. */
export const replayDebugTestRuns = Effect.fn('ApexReplayDebugger.replayDebugTestRuns')(function* (
  syncRuns: readonly SyncTestRun[]
) {
  const replayLogs = yield* downloadReplayLogs(syncRuns);
  if (replayLogs.length === 0) return;
  // One log replays as before. Several replay in the background so the progress and the Test Explorer run end
  // now, while the user steps through each session.
  if (replayLogs.length === 1) {
    yield* launchFromLogFile(replayLogs[0].logPath, false);
  } else {
    const extensionScope = yield* getExtensionScope();
    yield* Effect.forkIn(replayInOrder(replayLogs), extensionScope);
  }
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* showDebugTestOutcome(
    yield* api.v2.services.NotificationModeService,
    syncRuns.reduce((failing, { result }) => failing + result.summary.failing, 0)
  );
});

const debugTests = Effect.fn('ApexReplayDebugger.debugTests')(function* (targets: readonly DebugTarget[]) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  // ProjectService's folders (test results, debug logs) need an open workspace, so there's nothing to do
  // without one
  const { isEmpty } = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfo());
  if (isEmpty) return;
  if (!(yield* ensureTraceFlagsForCurrentUser())) return;

  if (checkpointService.hasOneOrMoreActiveCheckpoints()) {
    if (!(yield* sfCreateCheckpointsCommand())) return;
  }

  const retrieveCodeCoverage = yield* retrieveTestCodeCoverage();
  const outputDir = yield* api.v2.services.ProjectService.use(service => service.getApexTestResultsFolder());
  // A synchronous run takes a single class, so a multi-class selection runs one target at a time
  yield* Effect.forEach(targets, target => runSyncTests(target, retrieveCodeCoverage, outputDir), {
    concurrency: 1
  }).pipe(Effect.flatMap(replayDebugTestRuns));
});

export const withDebugTestProgress = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const promptService = yield* api.v2.services.PromptService;
    const progressLocation = yield* api.v2.services.NotificationModeService.use(service =>
      service.getProgressLocation(COMMAND)
    );
    return yield* work.pipe(
      promptService.withProgress(`Running ${nls.localize('debug_test_exec_name')}`, progressLocation)
    );
  }).pipe(Effect.mapError(error => new DebugTestError({ message: nls.localize('debug_test_failed', String(error)) })));

/**
 * `{ name }`: one class (code lens, Launch Apex Replay Debugger with Current File).
 * `{ classNames, methodNames }`: a Test Explorer selection, debugged as one batch with one notification.
 * `methodNames` take the `Class.method` / `ns.Class.method` form that `sf.test.view.debugSingleTest` takes.
 */
export type DebugTestsArg = { name: string } | { classNames: readonly string[]; methodNames: readonly string[] };

export const debugTestsCommand = Effect.fn('debugTestsCommand')(function* (arg: DebugTestsArg) {
  const targets = 'name' in arg ? [{ className: arg.name }] : toDebugTargets(arg.classNames, arg.methodNames);
  yield* debugTests(targets).pipe(withDebugTestProgress);
});

export const debugSingleTestCommand = Effect.fn('debugSingleTestCommand')(function* (test: { name: string }) {
  yield* debugTests(toDebugTargets([], [test.name])).pipe(withDebugTestProgress);
});
