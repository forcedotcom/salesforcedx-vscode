/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  mockCreateTestRun,
  activeTestService,
  mockWriteTestResultJsonFile,
  TestServiceError,
  appendToChannel,
  showSuccessNotification,
  showErrorWithActions,
  makeTestResult,
  settingsValues,
  runEff,
  fakeRun,
  makeTestService,
  completedRun,
  setTestService
} from './apexTestExecutionFixtures';
import * as Effect from 'effect/Effect';
import * as Deferred from 'effect/Deferred';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as HashMap from 'effect/HashMap';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { runApexTests } from '../../../src/commands/apexTestRunUtils';
import { ApexTestExecutionService } from '../../../src/views/apexTestExecutionService';
import { trackApexTestResultsVisibility } from '../../../src/views/apexTestResultsVisibility';

describe('Live Apex test runs', () => {
  it.each([
    ['pkg.MyTests', 'pkg'],
    ['pkg.MyTests', undefined],
    ['MyTests', 'pkg']
  ])('tracks %s methods with namespace %s exactly once', async (className, namespace) => {
    await runEff(
      Effect.gen(function* () {
        const service = yield* ApexTestExecutionService;
        const live = yield* service.startLiveRun(
          {
            testLevel: 'RunSpecifiedTests',
            tests: [{ className, namespace, testMethods: ['first', 'second'] }]
          },
          []
        );
        expect(live.methods).toEqual(['pkg.MyTests.first', 'pkg.MyTests.second']);
      }).pipe(Effect.scoped)
    );
  });

  it.each([
    ['default', 'openOnTestStart', 0, true],
    ['default', 'openOnTestFailure', 0, false],
    ['default', 'openOnTestFailure', 1, true],
    ['default', 'openExplorerOnTestStart', 1, false],
    ['default', 'neverOpen', 1, false],
    ['always', 'neverOpen', 0, true],
    ['onFailure', 'openOnTestStart', 0, false],
    ['onFailure', 'neverOpen', 1, true],
    ['never', 'openOnTestStart', 1, false]
  ])('honors Apex %s with VS Code %s and %i failures', async (apex, autoOpen, failing, shouldReveal) => {
    settingsValues.openApexTestRuns = apex;
    const configuration = vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
      ...vscode.workspace.getConfiguration(),
      get: vi.fn().mockReturnValue(autoOpen)
    });
    try {
      const result = makeTestResult({ failing });
      setTestService(makeTestService({ runTestAsynchronous: vi.fn().mockReturnValue(completedRun(result)) }));
      await runEff(
        Effect.gen(function* () {
          const service = yield* ApexTestExecutionService;
          const live = yield* service.startLiveRun({ testLevel: 'RunAllTestsInOrg' }, []);
          expect(vscode.commands.executeCommand).toHaveBeenCalledTimes(
            apex === 'always' || (apex === 'default' && autoOpen === 'openOnTestStart') ? 1 : 0
          );
          yield* service.streamTestRun({
            liveRun: live,
            payload: { testLevel: 'RunAllTestsInOrg' },
            codeCoverage: false,
            run: fakeRun().run,
            testsToRun: []
          });
          yield* service.publishCompletedResult(live, result);
          const latest = (yield* SubscriptionRef.get(service.runState)).published;
          expect(HashMap.getUnsafe(latest, result.summary.orgId.slice(0, 15))).toEqual([
            expect.objectContaining({ result, executionId: live.id })
          ]);
          expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([]);
        }).pipe(Effect.scoped)
      );
      expect(vscode.commands.executeCommand).toHaveBeenCalledTimes(shouldReveal ? 1 : 0);
      if (shouldReveal) {
        expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.apex.test.runResults.focus', {
          preserveFocus: true
        });
      }
    } finally {
      delete settingsValues.openApexTestRuns;
      configuration.mockRestore();
    }
  });

  it('keeps a finalizing run visible while another submission fails', async () => {
    await runEff(
      Effect.gen(function* () {
        const service = yield* ApexTestExecutionService;
        const payload = { testLevel: 'RunAllTestsInOrg' } as const;
        const result = makeTestResult();
        const { run } = fakeRun();
        setTestService(makeTestService({ runTestAsynchronous: vi.fn().mockReturnValue(completedRun(result)) }));
        const first = yield* service.startLiveRun(payload, []);
        yield* service.streamTestRun({ liveRun: first, payload, codeCoverage: false, run, testsToRun: [] });
        setTestService(
          makeTestService({
            runTestAsynchronous: vi
              .fn()
              .mockReturnValue(Effect.fail(new TestServiceError({ message: 'Submission failed' })))
          })
        );
        const second = yield* Effect.gen(function* () {
          const live = yield* service.startLiveRun(payload, []);
          const outcome = yield* service
            .streamTestRun({ liveRun: live, payload, codeCoverage: false, run, testsToRun: [] })
            .pipe(Effect.exit);
          expect(Exit.isFailure(outcome)).toBe(true);
          return live;
        }).pipe(Effect.scoped);
        expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([
          expect.objectContaining({ id: second.id, phase: 'error', finishedAt: expect.any(Number) }),
          expect.objectContaining({ id: first.id, phase: 'finalizing', result })
        ]);
        yield* service.publishCompletedResult(first, result);
        expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([
          expect.objectContaining({ id: second.id, phase: 'error' })
        ]);
      }).pipe(Effect.scoped)
    );
  });

  it('writes the complete command report in one call after opening Apex Test Runs', async () => {
    settingsValues.openApexTestRuns = 'always';
    mockCreateTestRun.mockReturnValue(fakeRun().run);
    const report = '=== Test Results\nMyClass.testA Pass\n\n=== Test Summary\nOutcome Passed';
    activeTestService.formatHumanReport.mockReturnValue(Effect.succeed(report));
    try {
      await runEff(
        runApexTests({
          payload: { testLevel: 'RunAllTestsInOrg' },
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          concise: false,
          telemetryTrigger: 'quickPick'
        })
      );
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.apex.test.runResults.focus', {
        preserveFocus: true
      });
      expect(appendToChannel).toHaveBeenCalledExactlyOnceWith(report);
      expect(appendToChannel).toHaveBeenCalledAfter(vi.mocked(vscode.commands.executeCommand));
    } finally {
      delete settingsValues.openApexTestRuns;
    }
  });

  it('cancels a command-created TestRun, closes the submitted run scope, and ends without a completion notification', async () => {
    const { run, end } = fakeRun();
    const listeners = new Set<Parameters<vscode.CancellationToken['onCancellationRequested']>[0]>();
    const dispose = vi.fn();
    const token: vscode.CancellationToken = {
      isCancellationRequested: false,
      onCancellationRequested: listener => {
        listeners.add(listener);
        return {
          dispose: () => {
            listeners.delete(listener);
            dispose();
          }
        };
      }
    };
    mockCreateTestRun.mockReturnValue({ ...run, token });
    const abortServerRun = vi.fn();
    await runEff(
      Effect.gen(function* () {
        const submitted = yield* Deferred.make<void>();
        const abortStarted = yield* Deferred.make<void>();
        const abortFinished = yield* Deferred.make<void>();
        setTestService(
          makeTestService({
            runTestAsynchronous: vi
              .fn()
              .mockReturnValue(
                Effect.acquireRelease(Effect.void, () =>
                  Effect.sync(abortServerRun).pipe(
                    Effect.andThen(Deferred.succeed(abortStarted, undefined)),
                    Effect.andThen(Deferred.await(abortFinished))
                  )
                ).pipe(Effect.andThen(Deferred.succeed(submitted, undefined)), Effect.as({ stream: Stream.never }))
              )
          })
        );
        const fiber = yield* runApexTests({
          payload: { testLevel: 'RunAllTestsInOrg' },
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          concise: false,
          telemetryTrigger: 'quickPick'
        }).pipe(Effect.forkChild);
        yield* Deferred.await(submitted);
        yield* Effect.yieldNow;
        yield* Effect.sync(() => listeners.forEach(listener => listener(undefined)));
        yield* Deferred.await(abortStarted);
        const service = yield* ApexTestExecutionService;
        expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([
          expect.objectContaining({ phase: 'canceling' })
        ]);
        yield* Deferred.succeed(abortFinished, undefined);
        expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
        expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([
          expect.objectContaining({ phase: 'canceled', finishedAt: expect.any(Number) })
        ]);
      })
    );
    expect(abortServerRun).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
    expect(showSuccessNotification).not.toHaveBeenCalled();
    expect(showErrorWithActions).not.toHaveBeenCalled();
    expect(mockWriteTestResultJsonFile).not.toHaveBeenCalled();
  });

  it.each(['always', 'onFailure'])('does not refocus a visible panel for %s', async preference => {
    const dispose = trackApexTestResultsVisibility({ visible: true }, () => 'previous');
    settingsValues.openApexTestRuns = preference;
    try {
      mockCreateTestRun.mockReturnValue(fakeRun().run);
      setTestService(
        makeTestService({
          runTestAsynchronous: vi.fn().mockReturnValue(completedRun(makeTestResult({ failing: 1, outcome: 'Failed' })))
        })
      );
      await runEff(
        runApexTests({
          payload: { testLevel: 'RunAllTestsInOrg' },
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          concise: false,
          telemetryTrigger: 'quickPick'
        })
      );
      expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    } finally {
      delete settingsValues.openApexTestRuns;
      dispose();
    }
  });

  it.each(['Aborted', 'Skipped', 'Failed'] as const)(
    'treats an externally aborted job with a %s snapshot as cancellation',
    async outcome => {
      const { run, end } = fakeRun();
      mockCreateTestRun.mockReturnValue(run);
      const snapshot = makeTestResult({ outcome });
      setTestService(
        makeTestService({ runTestAsynchronous: vi.fn().mockReturnValue(completedRun(snapshot, 'Aborted')) })
      );
      await runEff(
        Effect.gen(function* () {
          const service = yield* ApexTestExecutionService;
          const exit = yield* Effect.exit(
            runApexTests({
              payload: { testLevel: 'RunAllTestsInOrg' },
              outputDir: URI.file('/tmp'),
              codeCoverage: false,
              concise: false,
              telemetryTrigger: 'quickPick'
            })
          );
          expect(Exit.hasInterrupts(exit)).toBe(true);
          expect((yield* SubscriptionRef.get(service.runState)).live).toEqual([
            expect.objectContaining({ phase: 'canceled' })
          ]);
        })
      );
      expect(end).toHaveBeenCalledOnce();
      expect(mockWriteTestResultJsonFile).not.toHaveBeenCalled();
      expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    }
  );
});
