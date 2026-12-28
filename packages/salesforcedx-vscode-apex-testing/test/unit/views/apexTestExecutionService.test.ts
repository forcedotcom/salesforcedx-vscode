/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TestResult } from '@salesforce/vscode-services/v2';
import {
  activeTestService,
  mockUpdateTestRunResults,
  mockGetTestResultsFolder,
  mockReadTestRunIdFile,
  TestServiceError,
  appendToChannel,
  showSuccessNotification,
  showErrorWithActions,
  makeTestResult,
  readFile,
  settingsValues,
  runEff,
  runExit,
  executionService,
  discoverClasses,
  mockDiscoverTests,
  toolingTestClass,
  makeTreeContext,
  inWorkspaceTag,
  orgOnlyTag,
  staleTag,
  fakeItem,
  fakeRun,
  cancellationToken,
  makeTestService,
  completedRun,
  makeCtx,
  setTestService
} from './apexTestExecutionFixtures';
import type { Mock as VitestMock } from 'vitest';
import { TestResultSchema } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';
import * as Deferred from 'effect/Deferred';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as HashMap from 'effect/HashMap';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { nls } from '../../../src/messages';
import { ApexTestExecutionService } from '../../../src/views/apexTestExecutionService';
import { ApexTestTreeService } from '../../../src/views/apexTestTreeService';
import { makeTestController } from './testExplorerFixtures';

describe('ApexTestExecutionService', () => {
  describe('executeTests', () => {
    it('keeps provisional failures running, then publishes one authoritative failure and source location', async () => {
      const { controller } = makeTestController();
      const { run, started } = fakeRun();
      const snapshot = Schema.decodeSync(TestResultSchema)({
        ...makeTestResult({ testsRan: 1, failing: 1, outcome: 'Failed' }),
        tests: [
          {
            apexClass: { name: 'MyClass', fullName: 'MyClass' },
            methodName: 'testA',
            fullName: 'MyClass.testA',
            outcome: 'Fail',
            runTime: 10
          }
        ]
      });
      const finalSnapshot = Schema.decodeSync(TestResultSchema)({
        ...snapshot,
        tests: [
          {
            ...snapshot.tests[0],
            message: 'authoritative failure',
            stackTrace: 'Class.MyClass.testA: line 7, column 1'
          }
        ]
      });
      await runEff(
        Effect.gen(function* () {
          yield* discoverClasses(makeTreeContext(controller), [toolingTestClass('MyClass', ['testA'])]);
          const tree = yield* ApexTestTreeService;
          const method = (yield* tree.withTestItems(items => items.findResultItem(snapshot.tests[0])))!;
          const progressApplied = yield* Deferred.make<undefined>();
          const finish = yield* Deferred.make<void>();
          setTestService(
            makeTestService({
              runTestAsynchronous: vi.fn().mockReturnValue(
                Effect.succeed({
                  stream: Stream.make({
                    _tag: 'Progress' as const,
                    status: 'Processing',
                    classesCompleted: 1,
                    classesEnqueued: 2,
                    snapshot
                  }).pipe(
                    Stream.concat(
                      progressApplied.pipe(
                        Deferred.succeed(undefined),
                        Effect.andThen(Deferred.await(finish)),
                        Effect.as({
                          _tag: 'Result' as const,
                          result: { status: 'Completed' },
                          snapshot: finalSnapshot
                        }),
                        Stream.fromEffect
                      )
                    )
                  )
                })
              )
            })
          );
          const fiber = yield* executionService
            .executeTests({
              outputDir: URI.file('/tmp'),
              codeCoverage: true,
              token: cancellationToken,
              run,
              testsToRun: [method],
              runAllTestsInOrg: false
            })
            .pipe(Effect.forkChild);
          yield* Deferred.await(progressApplied);
          expect(started).toEqual([method]);
          expect(run.failed).not.toHaveBeenCalled();
          expect(mockUpdateTestRunResults).toHaveBeenCalledWith(expect.objectContaining({ provisional: true }));
          const execution = yield* ApexTestExecutionService;
          const [live] = (yield* SubscriptionRef.get(execution.runState)).live;
          expect(live).toMatchObject({
            phase: 'running',
            methods: ['MyClass.testA'],
            progress: { classesCompleted: 1, classesEnqueued: 2 },
            result: snapshot
          });
          yield* Deferred.succeed(finish, undefined);
          yield* Fiber.join(fiber);
          expect((yield* SubscriptionRef.get(execution.runState)).live).toEqual([]);
          const saved = HashMap.getUnsafe((yield* SubscriptionRef.get(execution.runState)).published, live.orgId!);
          expect(saved).toEqual([expect.objectContaining({ executionId: live.id, result: finalSnapshot })]);
        })
      );
      expect(run.failed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'method:MyClass.testA' }),
        expect.objectContaining({
          message: 'authoritative failure\n\nClass.MyClass.testA: line 7, column 1',
          location: expect.objectContaining({
            uri: URI.file('/project/MyClass.cls'),
            range: expect.objectContaining({ start: expect.objectContaining({ line: 6 }) })
          })
        }),
        10
      );
      expect(activeTestService.formatHumanReport).toHaveBeenCalledWith(finalSnapshot, {
        detailedCoverage: true,
        concise: false,
        color: false
      });
      expect(run.appendOutput).toHaveBeenCalledWith('Formatted test report\r\n');
    });

    it.each(['always', 'never'])(
      'honors Apex %s in Web Console with the built-in results panel disabled',
      async apex => {
        settingsValues.openApexTestRuns = apex;
        const originalAppName = vscode.env.appName;
        const configuration = vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
          ...vscode.workspace.getConfiguration(),
          get: vi.fn().mockReturnValue('neverOpen')
        });
        Object.assign(vscode.env, { appName: 'Web Console' });
        const { run } = fakeRun();
        try {
          await runEff(
            executionService.executeTests({
              outputDir: URI.file('/tmp'),
              codeCoverage: true,
              token: cancellationToken,
              run,
              testsToRun: [fakeItem('method:MyClass.testA', 'testA')],
              runAllTestsInOrg: false
            })
          );
        } finally {
          delete settingsValues.openApexTestRuns;
          Object.assign(vscode.env, { appName: originalAppName });
          configuration.mockRestore();
        }
        expect(activeTestService.formatHumanReport).not.toHaveBeenCalled();
        expect(run.appendOutput).not.toHaveBeenCalled();
        if (apex === 'always') {
          expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.apex.test.runResults.focus', {
            preserveFocus: true
          });
        } else {
          expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('sf.apex.test.runResults.focus', {
            preserveFocus: true
          });
        }
      }
    );

    it('falls back to the summary when the desktop formatter returns no text', async () => {
      const { run } = fakeRun();
      activeTestService.formatHumanReport.mockReturnValueOnce(Effect.succeed(''));
      await runEff(
        executionService.executeTests({
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          token: cancellationToken,
          run,
          testsToRun: [fakeItem('method:MyClass.testA', 'testA')],
          runAllTestsInOrg: false
        })
      );
      expect(run.appendOutput).toHaveBeenCalledWith(expect.stringContaining('Test execution completed. Tests ran: 1'));
    });

    it('emits the run-path sentinel once when tests ran', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run } = fakeRun();
      setTestService(makeTestService());
      await runEff(
        executionService.executeTests({
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          token: cancellationToken,
          run,
          testsToRun: [method],
          runAllTestsInOrg: false
        })
      );
      expect(appendToChannel).toHaveBeenCalledTimes(1);
      expect(appendToChannel).toHaveBeenCalledWith('Ended SFDX: Run Apex Tests');
    });

    const runWithOutcome = (outcome: TestResult['summary']['outcome'], failing = 0) => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run } = fakeRun();
      const testsRan = Math.max(failing, 1);
      const passing = testsRan - failing;
      setTestService(
        makeTestService({
          runTestAsynchronous: vi
            .fn()
            .mockReturnValue(
              completedRun(makeTestResult({ outcome, testsRan, failing, passing, failRate: failing ? '100%' : '0%' }))
            )
        })
      );
      return runEff(
        executionService.executeTests({
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          token: cancellationToken,
          run,
          testsToRun: [method],
          runAllTestsInOrg: false
        })
      );
    };

    it('shows the success notification when the run passed', async () => {
      await runWithOutcome('Passed');
      expect(showSuccessNotification).toHaveBeenCalledTimes(1);
      expect(showErrorWithActions).not.toHaveBeenCalled();
    });

    it('shows the failing-tests notification instead of success when the run has failing tests', async () => {
      await runWithOutcome('Failed', 2);
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(showErrorWithActions).toHaveBeenCalledWith(
        'SFDX: Run Apex Tests completed with 2 failing test(s). Check the output for details.',
        []
      );
    });

    it('uses the RunAllTestsInOrg payload (no buildAsyncPayload) when runAllTestsInOrg', async () => {
      const buildAsyncPayload = vi.fn();
      const runTestAsynchronous = vi.fn().mockReturnValue(completedRun(makeTestResult({ testsRan: 1 })));
      setTestService(makeTestService({ buildAsyncPayload, runTestAsynchronous }));
      const { run } = fakeRun();
      await runEff(
        executionService.executeTests({
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          token: cancellationToken,
          run,
          testsToRun: [],
          runAllTestsInOrg: true
        })
      );
      expect(buildAsyncPayload).not.toHaveBeenCalled();
      const payload = runTestAsynchronous.mock.calls[0][0] as { testLevel: string };
      expect(payload.testLevel).toBe('RunAllTestsInOrg');
    });

    it('marks tests errored when apex-node returns an invalid TestResult', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run, errored, end } = fakeRun();
      setTestService(
        makeTestService({
          runTestAsynchronous: vi
            .fn()
            .mockReturnValue(Effect.fail(new TestServiceError({ message: 'Invalid TestResult' })))
        })
      );
      const ctx = makeCtx({
        controller: {
          items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
          createTestRun: vi.fn(() => run)
        } as unknown as vscode.TestController
      });
      await runEff(
        executionService.runTests(
          ctx,
          { include: [method] } as unknown as vscode.TestRunRequest,
          cancellationToken,
          false,
          'workspace-first'
        )
      );
      expect(errored.map(item => item.test)).toContain(method);
      expect(end).toHaveBeenCalled();
    });

    it('records lastProcessedResultFile so the watcher dedupes the same URI', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run } = fakeRun();
      const testRunId = '7073t000061uwZI';
      const runTestAsynchronous = vi.fn().mockReturnValue(completedRun(makeTestResult({ testsRan: 1, testRunId })));
      setTestService(makeTestService({ runTestAsynchronous }));
      const ctx = makeCtx();
      // executeTests writes the Ref; a subsequent onResultFileCreate for the same file must skip re-apply.
      mockReadTestRunIdFile.mockReturnValue(Effect.succeed(testRunId));
      await runEff(
        Effect.gen(function* () {
          yield* executionService.executeTests({
            outputDir: URI.file('/tmp'),
            codeCoverage: false,
            token: cancellationToken,
            run,
            testsToRun: [method],
            runAllTestsInOrg: false
          });
          mockUpdateTestRunResults.mockClear();
          yield* executionService.onResultFileCreate(
            ctx,
            URI.file('/tmp'),
            URI.file(`/tmp/test-result-${testRunId}.json`)
          );
        })
      );
      // onResultFileCreate saw the same URI executeTests already claimed -> no second result apply.
      expect(mockUpdateTestRunResults).not.toHaveBeenCalled();
    });

    it('selects and applies results only to live methods after discovery, edits, and class deletion', async () => {
      const { controller, createTestRun } = makeTestController();
      const ctx = makeTreeContext(controller);
      const { run } = fakeRun();
      const detachedRun = fakeRun();
      createTestRun.mockReturnValue(detachedRun.run);
      const editedClasses = [toolingTestClass('MyClass', ['retained', 'fresh'], 'pkg')];
      const snapshot = Schema.decodeSync(TestResultSchema)({
        ...makeTestResult({ testsRan: 3, passing: 3 }),
        tests: [
          {
            apexClass: { name: 'MyClass', namespacePrefix: 'pkg', fullName: 'pkg.MyClass' },
            methodName: 'fresh',
            fullName: 'pkg.MyClass.fresh',
            outcome: 'Pass',
            runTime: 10
          },
          {
            apexClass: { name: 'MyClass', namespacePrefix: 'pkg', fullName: 'pkg.MyClass' },
            methodName: 'old',
            fullName: 'pkg.MyClass.old',
            outcome: 'Pass',
            runTime: 20
          },
          {
            apexClass: { name: 'Doomed', fullName: 'Doomed' },
            methodName: 'testA',
            fullName: 'Doomed.testA',
            outcome: 'Pass',
            runTime: 30
          }
        ]
      });
      setTestService(
        makeTestService({
          runTestAsynchronous: vi.fn().mockReturnValue(
            Effect.succeed({
              stream: Stream.make(
                { _tag: 'Progress' as const, status: 'Processing', classesCompleted: 1, classesEnqueued: 2, snapshot },
                { _tag: 'Result' as const, result: { status: 'Completed' }, snapshot }
              )
            })
          )
        })
      );
      await runEff(
        Effect.gen(function* () {
          yield* discoverClasses(ctx, [
            toolingTestClass('MyClass', ['retained', 'old'], 'pkg'),
            toolingTestClass('Doomed', ['testA'])
          ]);
          const tree = yield* ApexTestTreeService;
          const { editedClass, deletedClass, old, doomedMethod } = yield* tree.withTestItems(
            ({ findClass, findResultItem }) => ({
              editedClass: findClass('pkg.MyClass')!,
              deletedClass: findClass('Doomed')!,
              old: findResultItem(snapshot.tests[1])!,
              doomedMethod: findResultItem(snapshot.tests[2])
            })
          );
          expect(old).toBe(editedClass.children.get('method:pkg.MyClass.old'));
          expect(doomedMethod).toBe(deletedClass.children.get('method:Doomed.testA'));

          mockDiscoverTests.mockReturnValue(Effect.succeed({ classes: editedClasses }));
          yield* tree.incrementalUpdate(
            ctx,
            new Map([
              ['pkg.MyClass', 'changed'],
              ['Doomed', 'deleted']
            ]),
            false
          );
          // A subsequent edit marks the newly discovered method stale too.
          yield* tree.incrementalUpdate(ctx, new Map([['pkg.MyClass', 'changed']]), false);

          const fresh = editedClass.children.get('method:pkg.MyClass.fresh')!;
          expect(fresh.tags).toEqual([inWorkspaceTag, staleTag]);
          yield* tree.withTestItems(({ findResultItem }) => {
            expect(findResultItem(snapshot.tests[0])).toBe(fresh);
            expect(findResultItem(snapshot.tests[1])).toBeUndefined();
            expect(findResultItem(snapshot.tests[2])).toBeUndefined();
          });
          expect(yield* tree.selectStaleMethods([editedClass, old, deletedClass], 'in-workspace')).toEqual([
            editedClass.children.get('method:pkg.MyClass.retained'),
            fresh
          ]);

          readFile.mockReturnValueOnce(Effect.succeed(JSON.stringify(snapshot)));
          yield* ApexTestExecutionService.use(service =>
            service.updateTestResults(ctx, URI.file('/tmp/test-result.json'))
          );
          expect(detachedRun.run.passed).toHaveBeenCalledExactlyOnceWith(fresh, 10);
          expect(detachedRun.end).toHaveBeenCalledOnce();

          vi.mocked(run.passed).mockImplementation(item => {
            expect(item).toBe(fresh);
            expect(item.tags).toEqual([inWorkspaceTag]);
          });
          yield* executionService.executeTests({
            outputDir: URI.file('/tmp'),
            codeCoverage: false,
            token: cancellationToken,
            run,
            testsToRun: [],
            runAllTestsInOrg: true
          });
          expect(run.passed).toHaveBeenCalledTimes(2);
        })
      );
    });

    it('surfaces payload construction failures as PayloadBuildError', async () => {
      const class1 = fakeItem('class:A', 'A');
      const { run } = fakeRun();
      setTestService(
        makeTestService({
          buildAsyncPayload: vi.fn().mockReturnValue(Effect.fail(new TestServiceError({ message: 'No payload' })))
        })
      );
      const exit = await runExit(
        executionService.executeTests({
          outputDir: URI.file('/tmp'),
          codeCoverage: false,
          token: cancellationToken,
          run,
          testsToRun: [class1],
          runAllTestsInOrg: false
        })
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        // Failure surfaces a tagged error (PayloadBuildError) on the typed channel.
        expect(JSON.stringify(exit.cause)).toContain('PayloadBuildError');
      }
    });
  });

  describe('debugTests', () => {
    it('errors org-only tests and does not delegate them to the debug command', async () => {
      const orgOnly = fakeItem('method:OrgOnly.testA', 'testA', { tags: [orgOnlyTag] });
      const { run, errored } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockClear();
      await runEff(executionService.debugTests(makeCtx(), [orgOnly], run));
      expect(errored.map(e => e.test)).toContain(orgOnly);
      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('sf.test.view.debugTests', expect.anything());
    });

    it('does NOT emit a channel sentinel on the debug path', async () => {
      const cls = fakeItem('class:A', 'A', { tags: [inWorkspaceTag] });
      const { run } = fakeRun();
      await runEff(executionService.debugTests(makeCtx(), [cls], run));
      expect(appendToChannel).not.toHaveBeenCalled();
    });

    it('errors the item with the failed-debug message when the debug command rejects', async () => {
      const cls = fakeItem('class:A', 'A', { tags: [inWorkspaceTag] });
      const { run, errored } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockReset();
      (vscode.commands.executeCommand as VitestMock).mockRejectedValue(new Error('dispatch boom'));
      await runEff(executionService.debugTests(makeCtx(), [cls], run));
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.test.view.debugTests', {
        classNames: ['A'],
        methodNames: []
      });
      expect(errored.map(e => e.test)).toContain(cls);
      expect((errored[0].message as unknown as { message: string }).message).toContain('Debug failed:');
    });

    it('skips method-level debug dispatch for a class already selected at class level', async () => {
      const cls = fakeItem('class:A', 'A', { tags: [inWorkspaceTag] });
      const method = fakeItem('method:A.testA', 'testA', { tags: [inWorkspaceTag] });
      const { run } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockReset();
      (vscode.commands.executeCommand as VitestMock).mockResolvedValue(undefined);
      await runEff(executionService.debugTests(makeCtx(), [cls, method], run));
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.test.view.debugTests', {
        classNames: ['A'],
        methodNames: []
      });
      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith(
        'sf.test.view.debugSingleTest',
        expect.anything()
      );
    });

    it('debugs a multi-class selection as one batch so it gets one notification', async () => {
      const clsA = fakeItem('class:A', 'A', { tags: [inWorkspaceTag] });
      const clsB = fakeItem('class:B', 'B', { tags: [inWorkspaceTag] });
      const methodC = fakeItem('method:C.testC', 'testC', { tags: [inWorkspaceTag] });
      const { run } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockReset();
      (vscode.commands.executeCommand as VitestMock).mockResolvedValue(undefined);
      await runEff(executionService.debugTests(makeCtx(), [clsA, clsB, methodC], run));
      expect(vscode.commands.executeCommand).toHaveBeenCalledTimes(1);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('sf.test.view.debugTests', {
        classNames: ['A', 'B'],
        methodNames: ['C.testC']
      });
    });

    it('errors every batched test when the batch debug command rejects', async () => {
      const clsA = fakeItem('class:A', 'A', { tags: [inWorkspaceTag] });
      const methodC = fakeItem('method:C.testC', 'testC', { tags: [inWorkspaceTag] });
      const { run, errored } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockReset();
      (vscode.commands.executeCommand as VitestMock).mockRejectedValue(new Error('dispatch boom'));
      await runEff(executionService.debugTests(makeCtx(), [clsA, methodC], run));
      expect(errored.map(e => e.test)).toEqual([clsA, methodC]);
    });

    it('errors a suite item with the not-supported message and does not dispatch it', async () => {
      const suite = fakeItem('suite:S', 'S', { tags: [inWorkspaceTag] });
      const { run, errored } = fakeRun();
      (vscode.commands.executeCommand as VitestMock).mockReset();
      (vscode.commands.executeCommand as VitestMock).mockResolvedValue(undefined);
      await runEff(executionService.debugTests(makeCtx(), [suite], run));
      expect(errored.map(e => e.test)).toContain(suite);
      expect((errored[0].message as unknown as { message: string }).message).toContain(
        'Test suites cannot be debugged'
      );
      expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    });
  });

  describe('runTests', () => {
    it('surfaces a run failure on every test via run.errored (run still ends)', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run, errored, end } = fakeRun();
      const runTestAsynchronous = vi
        .fn()
        .mockReturnValue(Effect.fail(new TestServiceError({ message: 'async run boom' })));
      setTestService(makeTestService({ runTestAsynchronous }));
      const ctx = makeCtx({
        controller: {
          items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
          createTestRun: vi.fn(() => run)
        } as unknown as vscode.TestController
      });
      await runEff(
        executionService.runTests(
          ctx,
          { include: [method] } as unknown as vscode.TestRunRequest,
          cancellationToken,
          false,
          'workspace-first'
        )
      );
      expect(errored.map(e => e.test)).toContain(method);
      expect(end).toHaveBeenCalled();
    });

    it('errors the run with TestTempFolderError when the results folder cannot be resolved', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const { run, errored } = fakeRun();
      mockGetTestResultsFolder.mockReturnValue(Effect.fail({ _tag: 'NoDefaultOrgError', message: 'no org' }));
      const runTestAsynchronous = vi.fn();
      setTestService(makeTestService({ runTestAsynchronous }));
      const ctx = makeCtx({
        controller: {
          items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
          createTestRun: vi.fn(() => run)
        } as unknown as vscode.TestController
      });
      await runEff(
        executionService.runTests(
          ctx,
          { include: [method] } as unknown as vscode.TestRunRequest,
          cancellationToken,
          false,
          'workspace-first'
        )
      );
      // getTempFolder maps the org-config failure to TestTempFolderError; runTests surfaces it per item.
      expect(errored.map(e => e.test)).toContain(method);
      expect(runTestAsynchronous).not.toHaveBeenCalled();
    });

    it('errors empty suites and ends without running when nothing remains', async () => {
      const suite = fakeItem('suite:Empty', 'Empty');
      const { run, errored, end } = fakeRun();
      const runTestAsynchronous = vi.fn();
      setTestService(makeTestService({ runTestAsynchronous }));
      // suite:Empty has no entry in the tree-service suiteToClasses Ref, so runTests treats it as empty.
      const ctx = makeCtx({
        controller: {
          items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
          createTestRun: vi.fn(() => run)
        } as unknown as vscode.TestController
      });
      await runEff(
        executionService.runTests(
          ctx,
          { include: [suite] } as unknown as vscode.TestRunRequest,
          cancellationToken,
          false,
          'workspace-first'
        )
      );
      expect(errored.map(e => e.test)).toContain(suite);
      expect(runTestAsynchronous).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalled();
    });

    it.each([
      ['class', 'class:MyClass'],
      ['method', 'method:MyClass.testA']
    ])('rejects an explicit mix of suites and a %s before building a payload', async (_type, id) => {
      const suite = fakeItem('suite:S', 'S');
      const individualTest = fakeItem(id, 'MyClass');
      const { run, errored, end } = fakeRun();
      const testService = makeTestService();
      setTestService(testService);
      (vscode.window.showErrorMessage as VitestMock).mockClear();
      const ctx = makeCtx({
        controller: {
          items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
          createTestRun: vi.fn(() => run)
        } as unknown as vscode.TestController
      });
      await runEff(
        executionService.runTests(
          ctx,
          { include: [suite, individualTest] } as unknown as vscode.TestRunRequest,
          cancellationToken,
          false,
          'workspace-first'
        )
      );
      const message = nls.localize('apex_test_mixed_selection_not_supported_message');
      expect(errored).toEqual([
        { test: suite, message: expect.objectContaining({ message }) },
        { test: individualTest, message: expect.objectContaining({ message }) }
      ]);
      expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(message);
      expect(testService.buildAsyncPayload).not.toHaveBeenCalled();
      expect(testService.runTestAsynchronous).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledOnce();
    });
  });

  describe('onResultFileCreate', () => {
    it('applies results for the expected file and dedupes a repeat for the same URI', async () => {
      readFile.mockImplementation(() => Effect.succeed(JSON.stringify(makeTestResult({ testsRan: 1 }))));
      mockReadTestRunIdFile.mockReturnValue(Effect.undefined);
      const ctx = makeCtx();
      const dir = URI.file('/tmp');
      const resultUri = URI.file('/tmp/test-result-default.json');
      await runEff(
        Effect.gen(function* () {
          yield* executionService.onResultFileCreate(ctx, dir, resultUri);
          yield* executionService.onResultFileCreate(ctx, dir, resultUri);
        })
      );
      expect(mockUpdateTestRunResults).toHaveBeenCalledTimes(1);
    });
  });
});
