/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// Break the import cycle apexTestExecutionService -> ... -> extensionProvider (whose layer references the
// service Defaults at module-eval). Tests provide layers directly via Effect.provide.
vi.mock('../../../src/services/extensionProvider', () => ({
  getApexTestingRuntime: vi.fn(),
  setAllServicesLayer: vi.fn()
}));

const mockCreateTestRun = vi.fn();
vi.mock('../../../src/views/testController', () => ({
  getTestController: () => ({ getController: () => ({ createTestRun: mockCreateTestRun }) })
}));

let activeTestService: ReturnType<typeof makeTestService>;

const mockUpdateTestRunResults = vi.fn();
vi.mock('../../../src/utils/testResultProcessor', async () => {
  const actual = await vi.importActual<typeof TestResultProcessor>('../../../src/utils/testResultProcessor');
  return {
    ...actual,
    updateTestRunResults: (...args: Parameters<typeof actual.updateTestRunResults>) => {
      mockUpdateTestRunResults(...args);
      return actual.updateTestRunResults(...args);
    }
  };
});
vi.mock('../../../src/utils/testReportGenerator', async () => {
  const EffectLib = await vi.importActual<typeof Effect>('effect/Effect');
  return { writeAndOpenTestReport: () => EffectLib.void };
});

const mockGetTestResultsFolder = vi.fn();
vi.mock('../../../src/utils/pathHelpers', async () => {
  const EffectLib = await vi.importActual<typeof Effect>('effect/Effect');
  const { URI: UriClass } = await vi.importActual<typeof VscodeUri>('vscode-uri');
  return {
    getTestResultsFolder: () => mockGetTestResultsFolder() ?? EffectLib.succeed(UriClass.file('/tmp/apex-test-results'))
  };
});

// writeTestResultJsonFile and readTestRunIdFile now both return an Effect (default Effect.void / Effect.succeed(undefined)).
const mockWriteTestResultJsonFile = vi.fn((..._a: unknown[]) => Effect.void);
const mockReadTestRunIdFile = vi.fn((..._a: unknown[]) => Effect.undefined as Effect.Effect<string | undefined>);
vi.mock('../../../src/utils/testUtils', async () => {
  const actual = await vi.importActual<typeof TestUtils>('../../../src/utils/testUtils');
  return {
    ...actual,
    writeTestResultJsonFile: (...a: unknown[]) => mockWriteTestResultJsonFile(...a),
    readTestRunIdFile: (...a: unknown[]) => mockReadTestRunIdFile(...a)
  };
});

import type { Mock as VitestMock } from 'vitest';
import type * as VscodeUri from 'vscode-uri';
import type * as TestUtils from '../../../src/utils/testUtils';
import type * as TestResultProcessor from '../../../src/utils/testResultProcessor';
import { TestResultSchema } from '@salesforce/apex-node/effect';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Data from 'effect/Data';
import * as Deferred from 'effect/Deferred';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  type TestResult,
  ApexTestService,
  ChannelService,
  ConnectionService,
  FsService,
  NotificationModeService,
  OrgMetadataCatalog,
  QueryService,
  DefaultOrgInfoSchema,
  SettingsService,
  TargetOrgRef,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { nls } from '../../../src/messages';
import { ApexTestRunCacheService } from '../../../src/testRunCache/apexTestRunCacheService';
import { runApexTests } from '../../../src/commands/apexTestRunUtils';
import { ApexTestExecutionService, type ExecutionContext } from '../../../src/views/apexTestExecutionService';
import { ApexTestTreeService } from '../../../src/views/apexTestTreeService';

class TestServiceError extends Data.TaggedError('TestServiceError')<{ readonly message: string }> {}

const appendToChannel = vi.fn(() => Effect.void);
const showSuccessNotification = vi.fn(() => Effect.void);
const showErrorWithActions = vi.fn((..._args: unknown[]) => Effect.void);
const makeTestResult = (summary: Partial<TestResult['summary']> = {}): TestResult =>
  Schema.decodeSync(TestResultSchema)({
    summary: {
      failRate: '0%',
      testsRan: 0,
      orgId: '00D3t000001vIruEAE',
      outcome: 'Passed',
      passing: 0,
      failing: 0,
      skipped: 0,
      passRate: '0%',
      skipRate: '0%',
      testStartTime: '2026-01-02T03:04:05.000Z',
      testExecutionTimeInMs: 0,
      testTotalTimeInMs: 0,
      commandTimeInMs: 0,
      hostname: 'localhost',
      ...summary
    },
    tests: []
  });
const readFile = vi.fn((_uri: URI) => Effect.succeed(JSON.stringify(makeTestResult())));
const mockFsService = {
  createDirectory: (_path: string) => Effect.void,
  toUri: (path: string | URI) => Effect.succeed(typeof path === 'string' ? URI.parse(path) : path),
  safeWriteFile: () => Effect.void,
  readFile: (uri: URI) => readFile(uri)
};
// Mirror the prior settings-mock defaults through the SettingsService accessor.
const settingsValues: Record<string, unknown> = {
  'retrieve-test-code-coverage': false,
  'test-run-concise': false,
  outputFormat: 'text',
  testSortOrder: 'runtime'
};
const mockApi = {
  v2: {
    services: {
      ApexTestService,
      ChannelService,
      NotificationModeService,
      FsService,
      SettingsService,
      ConnectionService,
      QueryService,
      OrgMetadataCatalog,
      TargetOrgRef
    }
  }
} as unknown as SalesforceVSCodeServicesApiV2;
const ExtProviderLayer = Layer.succeed(ExtensionProviderService, {
  getServicesApi: Effect.succeed(mockApi)
} as unknown as ExtensionProviderService['Service']);

const ServiceValuesLayer = Layer.mergeAll(
  Layer.succeed(ApexTestService, {
    getTestsInSuite: () => Effect.succeed([]),
    buildAsyncPayload: (...args: Parameters<typeof activeTestService.buildAsyncPayload>) =>
      activeTestService.buildAsyncPayload(...args),
    runTestAsynchronous: (...args: Parameters<typeof activeTestService.runTestAsynchronous>) =>
      activeTestService.runTestAsynchronous(...args),
    formatHumanReport: (...args: Parameters<ApexTestService['Service']['formatHumanReport']>) =>
      activeTestService.formatHumanReport(...args),
    readTestResult: (uri: URI) =>
      readFile(uri).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(TestResultSchema))))
  } as unknown as ApexTestService['Service']),
  Layer.succeed(ChannelService, { appendToChannel } as unknown as ChannelService['Service']),
  Layer.succeed(NotificationModeService, {
    showSuccessNotification,
    showErrorWithActions
  } as unknown as NotificationModeService['Service']),
  Layer.succeed(FsService, mockFsService as unknown as FsService['Service']),
  Layer.succeed(SettingsService, {
    getValue: (_section: string, key: string, defaultValue: unknown) =>
      Effect.succeed(key in settingsValues ? settingsValues[key] : defaultValue),
    getValueOrElse: (_section: string, key: string, defaultValue: unknown) =>
      Effect.succeed(key in settingsValues ? settingsValues[key] : defaultValue)
  } as unknown as SettingsService['Service']),
  Layer.succeed(ConnectionService, {
    getConnection: () => Effect.succeed({})
  } as unknown as ConnectionService['Service']),
  Layer.succeed(QueryService, { query: () => Effect.succeed({ totalSize: 0, records: Stream.empty }) } as never),
  Layer.succeed(OrgMetadataCatalog, {} as never),
  Layer.effect(
    TargetOrgRef,
    SubscriptionRef.make<typeof DefaultOrgInfoSchema.Type>({
      orgId: Schema.decodeSync(DefaultOrgInfoSchema)({ orgId: makeTestResult().summary.orgId }).orgId
    })
  )
);

// Fresh tree + execution service (fresh Refs) per layer build; ExtProviderLayer also stays ambient for the
// methods that yield ExtensionProviderService at call time.
const ServicesUnderTest = Layer.mergeAll(
  ApexTestExecutionService.layer,
  ApexTestTreeService.layer,
  ApexTestRunCacheService.layer
);
const buildLayer = () => Layer.mergeAll(ServicesUnderTest, ExtProviderLayer, ServiceValuesLayer);

// R is whatever the service methods require (ExecutionService/TreeService/CacheService/ExtensionProvider);
// buildLayer provides all of them, so erase R to never at the boundary.
const runEff = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromise(Effect.provide(effect as Effect.Effect<A, E, never>, buildLayer()) as Effect.Effect<A, E, never>);

const runExit = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromiseExit(
    Effect.provide(effect as Effect.Effect<A, E, never>, buildLayer()) as Effect.Effect<A, E, never>
  );

const executionService = {
  executeTests: (...args: Parameters<ApexTestExecutionService['Service']['executeTests']>) =>
    ApexTestExecutionService.use(service => service.executeTests(...args)),
  debugTests: (...args: Parameters<ApexTestExecutionService['Service']['debugTests']>) =>
    ApexTestExecutionService.use(service => service.debugTests(...args)),
  runTests: (...args: Parameters<ApexTestExecutionService['Service']['runTests']>) =>
    ApexTestExecutionService.use(service => service.runTests(...args)),
  onResultFileCreate: (...args: Parameters<ApexTestExecutionService['Service']['onResultFileCreate']>) =>
    ApexTestExecutionService.use(service => service.onResultFileCreate(...args))
};
const treeService = {
  getMethodItems: () => ApexTestTreeService.use(service => service.getMethodItems())
};

const tag = (id: string): vscode.TestTag => ({ id }) as vscode.TestTag;
const inWorkspaceTag = tag('in-workspace');
const orgOnlyTag = tag('org-only');
const staleTag = tag('stale');

type FakeItemOpts = { tags?: vscode.TestTag[]; children?: vscode.TestItem[] };
const fakeItem = (id: string, label: string, opts: FakeItemOpts = {}): vscode.TestItem => {
  const kids = opts.children ?? [];
  return {
    id,
    label,
    tags: opts.tags ?? [],
    children: {
      size: kids.length,
      forEach: (cb: (i: vscode.TestItem) => void) => kids.forEach(cb),
      [Symbol.iterator]: () => kids.map(child => [child.id, child] as const)[Symbol.iterator]()
    } as unknown as vscode.TestItemCollection
  } as unknown as vscode.TestItem;
};

const fakeRun = () => {
  const started: vscode.TestItem[] = [];
  const errored: { test: vscode.TestItem; message: vscode.TestMessage }[] = [];
  const end = vi.fn();
  return {
    run: {
      started: (t: vscode.TestItem) => started.push(t),
      errored: (t: vscode.TestItem, m: vscode.TestMessage) => errored.push({ test: t, message: m }),
      appendOutput: vi.fn(),
      passed: vi.fn(),
      failed: vi.fn(),
      skipped: vi.fn(),
      token: cancellationToken,
      end
    } as unknown as vscode.TestRun,
    started,
    errored,
    end
  };
};

const cancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: vi.fn() })
} as vscode.CancellationToken;

const makeTestService = (
  overrides: Partial<{
    buildAsyncPayload: VitestMock;
    runTestAsynchronous: VitestMock;
  }> = {}
) => ({
  buildAsyncPayload:
    overrides.buildAsyncPayload ??
    vi.fn().mockReturnValue(Effect.succeed({ testLevel: 'RunSpecifiedTests', skipCodeCoverage: true })),
  runTestAsynchronous:
    overrides.runTestAsynchronous ?? vi.fn().mockReturnValue(completedRun(makeTestResult({ testsRan: 1 }))),
  formatHumanReport: vi.fn((..._args: Parameters<ApexTestService['Service']['formatHumanReport']>) =>
    Effect.succeed('Formatted test report')
  )
});

const completedRun = (snapshot: TestResult) =>
  Effect.succeed({
    stream: Stream.make({ _tag: 'Result' as const, snapshot }),
    cancel: () => Effect.void
  });

const makeCtx = (overrides: Partial<ExecutionContext> = {}): ExecutionContext => ({
  controller: {
    items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
    createTestRun: vi.fn(() => fakeRun().run)
  } as unknown as vscode.TestController,
  orgOnlyTag,
  inWorkspaceTag,
  ...overrides
});

const setTestService = (svc: ReturnType<typeof makeTestService>) => {
  activeTestService = svc;
};

describe('ApexTestExecutionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Direct services API fixture; individual tests supply Effects and controlled streams.
    activeTestService = makeTestService();
    appendToChannel.mockImplementation(() => Effect.void);
    readFile.mockImplementation(() => Effect.succeed(JSON.stringify(makeTestResult())));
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
          const latest = yield* SubscriptionRef.get(service.latestResults);
          expect(HashMap.getUnsafe(latest, result.summary.orgId.slice(0, 15))).toEqual([
            expect.objectContaining({ result, executionId: live.id })
          ]);
          expect(yield* SubscriptionRef.get(service.liveRuns)).toEqual([]);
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
        expect(yield* SubscriptionRef.get(service.liveRuns)).toEqual([
          expect.objectContaining({ id: second.id, phase: 'error', finishedAt: expect.any(Number) }),
          expect.objectContaining({ id: first.id, phase: 'finalizing', result })
        ]);
        yield* service.publishCompletedResult(first, result);
        expect(yield* SubscriptionRef.get(service.liveRuns)).toEqual([
          expect.objectContaining({ id: second.id, phase: 'error' })
        ]);
      }).pipe(Effect.scoped)
    );
  });

  describe('executeTests', () => {
    it('keeps provisional failures running, then publishes one authoritative failure and source location', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA');
      const classItem = { ...fakeItem('class:MyClass', 'MyClass'), uri: URI.file('/project/MyClass.cls') };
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
                        Effect.as({ _tag: 'Result' as const, snapshot: finalSnapshot }),
                        Stream.fromEffect
                      )
                    )
                  )
                })
              )
            })
          );
          (yield* ApexTestTreeService.use(service => service.getMethodItems())).set('MyClass.testA', method);
          (yield* ApexTestTreeService.use(service => service.getClassItems())).set('MyClass', classItem);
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
          const [live] = yield* SubscriptionRef.get(execution.liveRuns);
          expect(live).toMatchObject({
            phase: 'running',
            methods: ['MyClass.testA'],
            progress: { classesCompleted: 1, classesEnqueued: 2 },
            result: snapshot
          });
          yield* Deferred.succeed(finish, undefined);
          yield* Fiber.join(fiber);
          expect(yield* SubscriptionRef.get(execution.liveRuns)).toEqual([]);
          const saved = HashMap.getUnsafe(yield* SubscriptionRef.get(execution.latestResults), live.orgId!);
          expect(saved).toEqual([expect.objectContaining({ executionId: live.id, result: finalSnapshot })]);
        })
      );
      expect(run.failed).toHaveBeenCalledExactlyOnceWith(
        method,
        expect.objectContaining({
          message: 'authoritative failure\n\nClass.MyClass.testA: line 7, column 1',
          location: expect.objectContaining({
            uri: classItem.uri,
            range: expect.objectContaining({ start: expect.objectContaining({ line: 6 }) })
          })
        }),
        10
      );
      expect(activeTestService.formatHumanReport).toHaveBeenCalledWith(finalSnapshot, {
        detailedCoverage: true,
        concise: false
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

    it('clears the stale tag from the run methods', async () => {
      const method = fakeItem('method:MyClass.testA', 'testA', { tags: [inWorkspaceTag, staleTag] });
      const { run } = fakeRun();
      await runEff(
        Effect.gen(function* () {
          const methods = yield* treeService.getMethodItems();
          methods.set('MyClass.testA', method);
          yield* executionService.executeTests({
            outputDir: URI.file('/tmp'),
            codeCoverage: false,
            token: cancellationToken,
            run,
            testsToRun: [method],
            runAllTestsInOrg: false
          });
        })
      );
      expect(method.tags?.some(t => t.id === 'stale')).toBe(false);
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
        expect(yield* SubscriptionRef.get(service.liveRuns)).toEqual([expect.objectContaining({ phase: 'canceling' })]);
        yield* Deferred.succeed(abortFinished, undefined);
        expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
        expect(yield* SubscriptionRef.get(service.liveRuns)).toEqual([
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
