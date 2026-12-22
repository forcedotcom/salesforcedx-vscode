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

export const mockCreateTestRun = vi.fn();
vi.mock('../../../src/views/testController', () => ({
  getTestController: () => ({ getController: () => ({ createTestRun: mockCreateTestRun }) })
}));

export let activeTestService: ReturnType<typeof makeTestService>;

export const mockDiscoverTests = vi.fn<() => Effect.Effect<{ classes: ToolingTestClass[] }>>();
vi.mock('../../../src/testDiscovery/testDiscovery', () => ({ discoverTests: () => mockDiscoverTests() }));

export const mockUpdateTestRunResults = vi.fn();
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

export const mockGetTestResultsFolder = vi.fn();
vi.mock('../../../src/utils/pathHelpers', async () => {
  const EffectLib = await vi.importActual<typeof Effect>('effect/Effect');
  const { URI: UriClass } = await vi.importActual<typeof VscodeUri>('vscode-uri');
  return {
    getTestResultsFolder: () => mockGetTestResultsFolder() ?? EffectLib.succeed(UriClass.file('/tmp/apex-test-results'))
  };
});

// writeTestResultJsonFile and readTestRunIdFile now both return an Effect (default Effect.void / Effect.succeed(undefined)).
export const mockWriteTestResultJsonFile = vi.fn((..._a: unknown[]) => Effect.void);
export const mockReadTestRunIdFile = vi.fn((..._a: unknown[]) => Effect.undefined as Effect.Effect<string | undefined>);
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
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import type * as vscode from 'vscode';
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
import { ApexTestRunCacheService } from '../../../src/testRunCache/apexTestRunCacheService';
import { PackageResolutionService } from '../../../src/testDiscovery/packageResolution';
import type { ToolingTestClass } from '../../../src/testDiscovery/schemas';
import { ApexTestExecutionService, type ExecutionContext } from '../../../src/views/apexTestExecutionService';
import { ApexTestTreeService, type TreeMutationContext } from '../../../src/views/apexTestTreeService';

export class TestServiceError extends Data.TaggedError('TestServiceError')<{ readonly message: string }> {}

export const appendToChannel = vi.fn(() => Effect.void);
export const showSuccessNotification = vi.fn(() => Effect.void);
export const showErrorWithActions = vi.fn((..._args: unknown[]) => Effect.void);
export const makeTestResult = (summary: Partial<TestResult['summary']> = {}): TestResult =>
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
export const readFile = vi.fn((_uri: URI) => Effect.succeed(JSON.stringify(makeTestResult())));
const mockFsService = {
  createDirectory: (_path: string) => Effect.void,
  toUri: (path: string | URI) => Effect.succeed(typeof path === 'string' ? URI.parse(path) : path),
  safeWriteFile: () => Effect.void,
  readFile: (uri: URI) => readFile(uri)
};
// Mirror the prior settings-mock defaults through the SettingsService accessor.
export const settingsValues: Record<string, unknown> = {
  'restore-previous-results': false,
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
    retrieveAllSuites: () => Effect.succeed([]),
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
  Layer.succeed(OrgMetadataCatalog, {
    resolveComponents: (references: readonly { fullName: string }[]) =>
      Effect.succeed(
        references.map(({ fullName }) => ({
          preferredUri: URI.file(`/project/${fullName}.cls`),
          presence: 'both'
        }))
      )
  } as unknown as OrgMetadataCatalog['Service']),
  Layer.succeed(PackageResolutionService, { resolve: () => Effect.succeed(new Map()) }),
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
export const runEff = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromise(Effect.provide(effect as Effect.Effect<A, E, never>, buildLayer()) as Effect.Effect<A, E, never>);

export const runExit = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromiseExit(
    Effect.provide(effect as Effect.Effect<A, E, never>, buildLayer()) as Effect.Effect<A, E, never>
  );

export const executionService = {
  executeTests: (...args: Parameters<ApexTestExecutionService['Service']['executeTests']>) =>
    ApexTestExecutionService.use(service => service.executeTests(...args)),
  debugTests: (...args: Parameters<ApexTestExecutionService['Service']['debugTests']>) =>
    ApexTestExecutionService.use(service => service.debugTests(...args)),
  runTests: (...args: Parameters<ApexTestExecutionService['Service']['runTests']>) =>
    ApexTestExecutionService.use(service => service.runTests(...args)),
  onResultFileCreate: (...args: Parameters<ApexTestExecutionService['Service']['onResultFileCreate']>) =>
    ApexTestExecutionService.use(service => service.onResultFileCreate(...args))
};
export const discoverClasses = (ctx: TreeMutationContext, classes: ToolingTestClass[]) =>
  ApexTestTreeService.use(tree =>
    Effect.sync(() => mockDiscoverTests.mockReturnValue(Effect.succeed({ classes }))).pipe(
      Effect.andThen(
        tree.discover({
          ...ctx,
          sessionStartTime: Date.now(),
          clearTree: () => ctx.controller.items.replace([]),
          updateTestResults: () => Promise.resolve()
        })
      )
    )
  );

export const toolingTestClass = (name: string, methods: string[], namespace?: string): ToolingTestClass => ({
  name,
  id: Option.none(),
  namespacePrefix: Option.fromNullishOr(namespace),
  testMethods: methods.map((method, index) => ({ name: method, line: index + 1, column: 1 }))
});

const tag = (id: string): vscode.TestTag => ({ id }) as vscode.TestTag;
export const inWorkspaceTag = tag('in-workspace');
export const orgOnlyTag = tag('org-only');
export const staleTag = tag('stale');
export const makeTreeContext = (controller: vscode.TestController): TreeMutationContext => ({
  controller,
  suiteTag: undefined,
  inWorkspaceTag,
  orgOnlyTag,
  staleTag
});

type FakeItemOpts = { tags?: vscode.TestTag[]; children?: vscode.TestItem[] };
export const fakeItem = (id: string, label: string, opts: FakeItemOpts = {}): vscode.TestItem => {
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

export const fakeRun = () => {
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

export const cancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: vi.fn() })
} as vscode.CancellationToken;

export const makeTestService = (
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

export const completedRun = (snapshot: TestResult, status = 'Completed') =>
  Effect.succeed({
    stream: Stream.make({ _tag: 'Result' as const, result: { status }, snapshot }),
    cancel: () => Effect.void
  });

export const makeCtx = (overrides: Partial<ExecutionContext> = {}): ExecutionContext => ({
  controller: {
    items: { forEach: vi.fn() } as unknown as vscode.TestItemCollection,
    createTestRun: vi.fn(() => fakeRun().run)
  } as unknown as vscode.TestController,
  orgOnlyTag,
  inWorkspaceTag,
  ...overrides
});

export const setTestService = (svc: ReturnType<typeof makeTestService>) => {
  activeTestService = svc;
};

beforeEach(() => {
  vi.clearAllMocks();
  // Direct services API fixture; individual tests supply Effects and controlled streams.
  activeTestService = makeTestService();
  appendToChannel.mockImplementation(() => Effect.void);
  readFile.mockImplementation(() => Effect.succeed(JSON.stringify(makeTestResult())));
});
