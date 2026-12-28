/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { TestResultSchema } from '@salesforce/apex-node/effect';
import { ExtensionProviderService, type SalesforceVSCodeServicesApiV2 } from '@salesforce/effect-ext-utils';
import {
  ApexLogService,
  ApexTestService,
  FailedToCreateConnectionError,
  FsService,
  HashableUri,
  NotificationModeService,
  ProjectService,
  PromptService
} from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type { Mock as VitestMock } from 'vitest';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  withCancellableProgress,
  withCancellableProgressReporting,
  withProgress,
  withProgressReporting
} from 'salesforcedx-vscode-services/out/src/vscode/prompts/promptProgress.js';

vi.mock('../../../src/channels', () => ({ writeToDebuggerOutputWindow: vi.fn() }));
vi.mock('../../../src/commands/launchFromLogFile', () => ({ launchFromLogFile: vi.fn() }));
vi.mock('vscode', async () => ({
  ...(await vi.importActual<typeof vscode>('vscode')),
  debug: {}
}));

import { launchFromLogFile } from '../../../src/commands/launchFromLogFile';
import {
  replayDebugTestRuns,
  replayInOrder,
  reportDebugTestDefects,
  runSyncTests,
  showDebugTestOutcome,
  toDebugTargets,
  withDebugTestProgress
} from '../../../src/commands/quickLaunch';

const showSuccessNotification = vi.fn((..._a: unknown[]) => Effect.void);
const notificationMode = { showSuccessNotification } as unknown as Parameters<typeof showDebugTestOutcome>[0];

const servicesApiLayer = (services: Partial<SalesforceVSCodeServicesApiV2['v2']['services']>) =>
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed({ v2: { services } } as unknown as SalesforceVSCodeServicesApiV2)
  });

const promptLayer = Layer.mock(PromptService, {
  withCancellableProgress,
  withCancellableProgressReporting,
  withProgress,
  withProgressReporting
});

const logId = '07L000000000001';
const result = Schema.decodeSync(TestResultSchema)({
  summary: {
    orgId: '00D000000000001',
    testsRan: 1,
    outcome: 'Passed',
    passing: 1,
    failing: 0,
    skipped: 0,
    failRate: '0%',
    passRate: '100%',
    skipRate: '0%',
    testStartTime: '2026-10-01T00:00:00Z',
    testExecutionTimeInMs: 1,
    testTotalTimeInMs: 1,
    commandTimeInMs: 1,
    hostname: 'https://example.my.salesforce.com'
  },
  tests: [
    {
      apexClass: { name: 'ExampleTest', fullName: 'ExampleTest' },
      methodName: 'runTest',
      fullName: 'ExampleTest.runTest',
      outcome: 'Pass',
      runTime: 1,
      apexLogId: logId
    }
  ]
});

describe('runSyncTests', () => {
  const outputDir = URI.file('/project/test-results');
  const payload = { testLevel: 'RunSpecifiedTests', skipCodeCoverage: true } as const;
  const buildSyncPayload = vi.fn<ApexTestService['Service']['buildSyncPayload']>();
  const runTestSynchronous = vi.fn<ApexTestService['Service']['runTestSynchronous']>();
  const writeResultFiles = vi.fn<ApexTestService['Service']['writeResultFiles']>();
  const layer = Layer.mergeAll(
    servicesApiLayer({ ApexTestService }),
    Layer.mock(ApexTestService, { buildSyncPayload, runTestSynchronous, writeResultFiles })
  );

  beforeEach(() => {
    buildSyncPayload.mockReturnValue(Effect.succeed(payload));
    runTestSynchronous.mockReturnValue(Effect.succeed(result));
    writeResultFiles.mockReturnValue(Effect.succeed([]));
  });

  it.each([
    { name: 'a class', methodNames: undefined, classNames: 'ExampleTest', tests: undefined },
    {
      name: 'selected methods',
      methodNames: ['runTest', 'otherTest'],
      classNames: undefined,
      tests: 'ExampleTest.runTest,ExampleTest.otherTest'
    }
  ])(
    'runs $name synchronously with debug logging and saves the JSON results',
    async ({ methodNames, classNames, tests }) => {
      const run = await Effect.runPromise(
        runSyncTests({ className: 'ExampleTest', methodNames }, false, outputDir).pipe(Effect.provide(layer))
      );

      expect(buildSyncPayload).toHaveBeenCalledWith({ ...payload, classNames, tests });
      expect(runTestSynchronous).toHaveBeenCalledWith(payload, true);
      expect(writeResultFiles).toHaveBeenCalledWith(
        result,
        outputDir,
        { resultFormats: ['json'] },
        { codeCoverage: false }
      );
      expect(run).toEqual({ label: 'ExampleTest', result });
    }
  );
});

describe('replayDebugTestRuns', () => {
  const logUri = URI.file(`/project/logs/${logId}.log`);
  const writeFile = vi.fn<FsService['Service']['writeFile']>();
  const launch = vi.mocked(launchFromLogFile);
  const layer = Layer.mergeAll(
    servicesApiLayer({ ApexLogService, FsService, NotificationModeService, ProjectService, PromptService }),
    promptLayer,
    Layer.mock(ApexLogService, { getLogBody: () => Effect.succeed('debug log body') }),
    Layer.mock(FsService, { HashableUri, createDirectory: () => Effect.void, writeFile }),
    Layer.mock(NotificationModeService, { showSuccessNotification }),
    Layer.mock(ProjectService, { getDebugLogsFolder: () => Effect.succeed(URI.file('/project/logs')) })
  );
  const replay = (tests: typeof result.tests = result.tests) =>
    replayDebugTestRuns([{ label: 'ExampleTest', result: { ...result, tests } }]).pipe(Effect.provide(layer));

  beforeEach(() => {
    writeFile.mockReturnValue(Effect.void);
    launch.mockReturnValue(Effect.succeed(true));
    showSuccessNotification.mockReturnValue(Effect.void);
  });

  it('saves the log, launches it, and reports success', async () => {
    await Effect.runPromise(replay());

    expect(writeFile).toHaveBeenCalledWith(
      expect.objectContaining({ scheme: logUri.scheme, path: logUri.path }),
      'debug log body'
    );
    expect(launch).toHaveBeenCalledWith(logUri.fsPath, false);
    expect(showSuccessNotification).toHaveBeenCalledWith(
      'Debug Apex Test Class',
      'Debug Test(s) successfully ran',
      false
    );
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it.each([
    { tests: [], message: 'No test results found' },
    { tests: [{ ...result.tests[0], apexLogId: undefined }], message: 'No debug log associated with test results' }
  ])('reports "$message" without launching or showing success', async ({ tests, message }) => {
    await Effect.runPromise(replay(tests));

    expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(message);
    expect(writeFile).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    expect(showSuccessNotification).not.toHaveBeenCalled();
  });

  it('reports a debugger launch defect at the command boundary without showing success', async () => {
    launch.mockReturnValue(Effect.die(new Error('launch failed')));

    await Effect.runPromise(replay().pipe(reportDebugTestDefects));

    expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      'Debug Test(s) failed: Error: launch failed'
    );
    expect(showSuccessNotification).not.toHaveBeenCalled();
  });
});

describe('withDebugTestProgress', () => {
  const layer = Layer.mergeAll(
    servicesApiLayer({ NotificationModeService, PromptService }),
    Layer.mock(NotificationModeService, { getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Window) }),
    promptLayer
  );

  beforeEach(() => {
    vi.mocked(vscode.window.withProgress).mockImplementation(async (_options, task) =>
      task({ report: vi.fn() }, new vscode.CancellationTokenSource().token)
    );
  });

  it('reports progress and returns a localized typed failure to the command boundary', async () => {
    const error = new FailedToCreateConnectionError({ message: 'connection failed' });

    await expect(
      Effect.runPromise(Effect.fail(error).pipe(withDebugTestProgress, Effect.provide(layer)))
    ).rejects.toMatchObject({
      _tag: 'DebugTestError',
      message: 'Debug Test(s) failed: FailedToCreateConnectionError: connection failed'
    });
    expect(vscode.window.withProgress).toHaveBeenCalledWith(
      { title: 'Running Debug Test(s)', location: vscode.ProgressLocation.Window, cancellable: false },
      expect.any(Function)
    );
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it('preserves defects through progress', async () => {
    const defect = new Error('launch failed');
    const exit = await Effect.runPromiseExit(Effect.die(defect).pipe(withDebugTestProgress, Effect.provide(layer)));

    expect(exit).toEqual(Exit.die(defect));
  });

  it('propagates interruption through progress and the defect reporter', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.interrupt.pipe(withDebugTestProgress, reportDebugTestDefects, Effect.provide(layer))
    );

    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });
});

describe('showDebugTestOutcome', () => {
  beforeEach(() => {
    // Restore the notification implementation after the shared mock reset.
    showSuccessNotification.mockImplementation(() => Effect.void);
  });

  it('shows the success notification when no test failed', async () => {
    await Effect.runPromise(showDebugTestOutcome(notificationMode, 0));
    expect(showSuccessNotification).toHaveBeenCalledWith(
      'Debug Apex Test Class',
      'Debug Test(s) successfully ran',
      false
    );
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it('shows a failing-tests error instead of success when any test failed', async () => {
    await Effect.runPromise(showDebugTestOutcome(notificationMode, 2));
    expect(showSuccessNotification).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('Debug Test(s) completed with 2 failing test(s)');
  });
});

/** Minimal event: `on` subscribes, `fire` notifies current subscribers. */
const makeEvent = <T>() => {
  const listeners = new Set<(value: T) => void>();
  return {
    on: (listener: (value: T) => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    fire: (value: T) => [...listeners].forEach(listener => listener(value))
  };
};

const flush = () => new Promise(resolve => setImmediate(resolve));

const runReplay = (logs: Parameters<typeof replayInOrder>[0]) =>
  Effect.runPromise(
    replayInOrder(logs).pipe(Effect.provide(Layer.mergeAll(servicesApiLayer({ PromptService }), promptLayer)))
  );

describe('replayInOrder', () => {
  const launch = launchFromLogFile as VitestMock;
  const logs = [
    { label: 'A.testA', logPath: '/logs/a.log' },
    { label: 'B.testB', logPath: '/logs/b.log' }
  ];
  let terminated: ReturnType<typeof makeEvent<{ type: string }>>;
  let activeChanged: ReturnType<typeof makeEvent<unknown>>;
  let cancelled: ReturnType<typeof makeEvent<void>>;
  let token: { isCancellationRequested: boolean; onCancellationRequested: (listener: () => void) => unknown };
  let debug: { activeDebugSession: unknown };

  beforeEach(() => {
    terminated = makeEvent();
    activeChanged = makeEvent();
    cancelled = makeEvent();
    token = { isCancellationRequested: false, onCancellationRequested: cancelled.on };
    debug = Object.assign(vscode.debug, {
      activeDebugSession: undefined,
      onDidTerminateDebugSession: terminated.on,
      onDidChangeActiveDebugSession: activeChanged.on
    });
    (vscode.window.withProgress as VitestMock).mockImplementation(
      (_options: unknown, task: (progress: unknown, token: unknown) => Promise<void>) =>
        task({ report: vi.fn() }, token)
    );
    launch.mockReturnValue(Effect.succeed(true));
  });

  it('waits for each replay session to end before launching the next', async () => {
    const done = runReplay(logs);
    await flush();
    expect(launch.mock.calls).toEqual([['/logs/a.log', false]]);

    terminated.fire({ type: 'apex-replay' });
    await flush();
    expect(launch.mock.calls).toEqual([
      ['/logs/a.log', false],
      ['/logs/b.log', false]
    ]);

    terminated.fire({ type: 'apex-replay' });
    await done;
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('ignores other debuggers ending', async () => {
    const done = runReplay(logs);
    await flush();
    terminated.fire({ type: 'node' });
    await flush();
    expect(launch).toHaveBeenCalledTimes(1);

    terminated.fire({ type: 'apex-replay' });
    await flush();
    terminated.fire({ type: 'apex-replay' });
    await done;
  });

  it('waits for VS Code to clear the active session after a replay ends', async () => {
    const done = runReplay(logs);
    await flush();
    // The terminate event can fire while VS Code still reports the finished session as active
    debug.activeDebugSession = { type: 'apex-replay' };
    terminated.fire({ type: 'apex-replay' });
    await flush();
    expect(launch).toHaveBeenCalledTimes(1);

    debug.activeDebugSession = undefined;
    activeChanged.fire(undefined);
    await flush();
    expect(launch).toHaveBeenLastCalledWith('/logs/b.log', false);

    terminated.fire({ type: 'apex-replay' });
    await done;
  });

  it('stops before the next log when cancelled', async () => {
    const done = runReplay(logs);
    await flush();
    token.isCancellationRequested = true;
    cancelled.fire();
    await done;
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('shows an error when launching a replay fails', async () => {
    launch.mockReturnValue(Effect.die(new Error('launch boom')));
    await runReplay(logs);
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('launch boom'));
  });
});

describe('toDebugTargets', () => {
  it('runs the selected methods of a class together, one target per class', () => {
    expect(toDebugTargets([], ['A.test1', 'B.test1', 'A.test2'])).toEqual([
      { className: 'A', methodNames: ['test1', 'test2'] },
      { className: 'B', methodNames: ['test1'] }
    ]);
  });

  it('keeps namespaced classes apart from same-named local classes', () => {
    expect(toDebugTargets([], ['ns.A.test1', 'A.test1'])).toEqual([
      { className: 'ns.A', methodNames: ['test1'] },
      { className: 'A', methodNames: ['test1'] }
    ]);
  });

  it('runs a class selected whole once, dropping its separately selected methods', () => {
    expect(toDebugTargets(['A'], ['A.test1', 'B.test1'])).toEqual([
      { className: 'A' },
      { className: 'B', methodNames: ['test1'] }
    ]);
  });
});
