/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import {
  ApexTestService,
  ConnectionService,
  FsService,
  OrgId,
  TargetOrgRef,
  type DefaultOrgInfo
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Option from 'effect/Option';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'vscode-uri';
import { ApexTestServiceLayer } from '../../../src/core/apexTestService';
import { ConnectionHost } from '../../../src/core/connectionHost';
import { RecordServiceLayer } from '../../../src/core/recordService';

const testRunId = '7073t000061uwZI';
const classId = '01p3t0000000001';
const queueId = '7093t0000000001';
const orgId = OrgId.make('00D000000000001');
const otherOrgId = OrgId.make('00D000000000002');
const suiteId = '05F000000000001';
const suitePath = '/tooling/sobjects/ApexTestSuite';
const membershipPath = '/tooling/sobjects/TestSuiteMembership';
const page = (records: unknown[]) => ({ records, totalSize: records.length, done: true });

const makeService = async (
  namespacePrefix: string | null = null,
  flow = false,
  flowResult: string | null = 'Pass',
  methodName: string | null = 'fails'
) => {
  let polls = 0;
  const query = vi.fn(async (soql: string) => {
    if (soql.startsWith('SELECT Status, ClassesCompleted')) {
      const status = polls++ === 0 ? 'Processing' : 'Completed';
      return page([{ Status: status, ClassesCompleted: status === 'Completed' ? 1 : 0, ClassesEnqueued: 1 }]);
    }
    if (soql.includes('FROM ApexTestRunResult'))
      return page([
        {
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          ClassesCompleted: 1,
          ClassesEnqueued: 1,
          MethodsEnqueued: 1,
          StartTime: '2026-11-28T10:00:00.000Z',
          EndTime: '2026-11-28T10:00:01.000Z',
          TestTime: 10,
          TestSetupTime: null,
          UserId: '0053t000007OxppAAC'
        }
      ]);
    if (soql.includes('FROM ApexTestQueueItem'))
      return page([
        {
          Id: queueId,
          Status: 'Processing',
          ApexClassId: flow ? null : classId,
          TestRunResultId: testRunId
        }
      ]);
    if (soql.includes('FROM FlowTestResult'))
      return page([
        {
          Id: '2hU3t0000000001',
          ApexTestQueueItemId: queueId,
          ApexTestResult: { RunTime: 23 },
          Result: flowResult,
          TestStartDateTime: '2026-11-28T10:00:00.000Z',
          TestEndDateTime: '2026-11-28T10:00:01.000Z',
          FlowTestId: '3203t0000000001',
          FlowDefinitionId: '3003t0000000001',
          FlowVersionNumber: 1,
          Error: flowResult === 'Error' ? 'Flow fault' : null,
          FailedAssertions: flowResult === 'Error' ? 'Flow assertion failed' : null,
          FlowTest: { DeveloperName: 'passes' },
          FlowDefinition: { DeveloperName: 'ExampleFlow', NamespacePrefix: namespacePrefix ?? null }
        }
      ]);
    if (soql.includes('FROM ApexTestResult'))
      return page([
        {
          Id: '07M3t0000000001',
          QueueItemId: queueId,
          StackTrace: polls > 1 ? 'Class.ExampleTest.fails: line 3, column 1' : null,
          Message: polls > 1 ? 'final diagnostic' : null,
          RunTime: 10,
          TestTimestamp: '2026-11-28T10:00:00.000Z',
          AsyncApexJobId: testRunId,
          MethodName: methodName,
          Outcome: 'Fail',
          ApexLogId: null,
          IsTestSetup: false,
          ApexClass: { Id: classId, Name: 'ExampleTest', NamespacePrefix: namespacePrefix }
        }
      ]);
    return page([]);
  });
  const update = vi.fn().mockResolvedValue([{ success: true }]);
  const request = vi.fn().mockResolvedValue(testRunId);
  const requestPost = vi.fn<(path: string, fields: unknown) => Promise<unknown>>();
  const connection = {
    tooling: { request, _baseUrl: () => '/tooling', query, update },
    requestPost,
    instanceUrl: 'https://example.my.salesforce.com',
    getAuthInfoFields: () => ({ orgId }),
    getUsername: () => 'user@example.com',
    getConnectionOptions: () => ({}),
    getApiVersion: () => '68.0',
    retrieveMaxApiVersion: () => Promise.resolve('68.0')
  } as unknown as Connection;
  const orgRef = Effect.runSync(SubscriptionRef.make<DefaultOrgInfo>({ orgId }));
  const service = await Effect.runPromise(
    ApexTestService.pipe(
      Effect.provide(ApexTestServiceLayer),
      Effect.provideService(ConnectionService, {
        getConnection: () => Effect.succeed(connection)
      } as unknown as ConnectionService['Service']),
      Effect.provideService(FsService, {
        uriToPath: (uri: URI) => Effect.succeed(uri.fsPath)
      } as unknown as FsService['Service']),
      Effect.provideService(TargetOrgRef, orgRef),
      Effect.provideService(ConnectionHost, {
        globalState: {
          get: () => undefined,
          keys: () => [],
          update: () => Promise.resolve(),
          setKeysForSync: () => undefined
        },
        messages: {
          expired: 'expired',
          expiredDetail: 'expired',
          login: 'login',
          refreshFailed: 'refresh failed',
          orgChanged: () => 'Target org changed'
        }
      }),
      Effect.provide(RecordServiceLayer)
    )
  );
  return {
    service,
    update,
    query,
    request,
    requestPost,
    switchOrg: () => Effect.runPromise(SubscriptionRef.set(orgRef, { orgId: otherOrgId }))
  };
};

const runWithPollingClock = Effect.fnUntraced(
  function* <A, E>(run: Effect.Effect<A, E, Scope.Scope>) {
    const fiber = yield* Effect.forkChild(Effect.scoped(run));
    yield* TestClock.adjust('2 seconds');
    return yield* Fiber.join(fiber);
  },
  Effect.provide(TestClock.layer()),
  effect => Effect.runPromise(effect)
);

describe('ApexTestService', () => {
  describe('buildSuite', () => {
    const packagedClassId = '01p000000000002';
    const membershipId = '05G000000000001';
    const suiteName = 'MySuite';
    const classes = ['ExampleTest', 'pkg.PackagedTest'];
    const builtSuite = page([{ Id: suiteId }]);

    it('creates a missing suite and its memberships through Tooling REST', async () => {
      const { service, query, requestPost } = await makeService();
      query
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page([]))
        .mockResolvedValue(page([{ Id: classId }]));
      requestPost
        .mockResolvedValueOnce({ success: true, id: suiteId, errors: [] })
        .mockResolvedValueOnce({ success: true, id: membershipId, errors: [] });

      await Effect.runPromise(service.buildSuite(suiteName, ['ExampleTest']));

      expect(requestPost.mock.calls).toEqual([
        [suitePath, { TestSuiteName: suiteName }],
        [membershipPath, { ApexClassId: classId, ApexTestSuiteId: suiteId }]
      ]);
    });

    it('reuses the suite and existing memberships when adding classes repeatedly', async () => {
      const { service, query, requestPost } = await makeService();
      query.mockImplementation(async soql => {
        if (soql.includes('FROM ApexTestSuite')) return builtSuite;
        if (soql.includes('FROM TestSuiteMembership')) {
          return page([
            { ApexClassId: classId },
            ...(requestPost.mock.calls.length > 0 ? [{ ApexClassId: packagedClassId }] : [])
          ]);
        }
        return page([{ Id: soql.includes("NamespacePrefix = 'pkg'") ? packagedClassId : classId }]);
      });
      requestPost.mockResolvedValue({ success: true, id: membershipId, errors: [] });

      await Effect.runPromise(service.buildSuite(suiteName, [...classes, classes[1]]));
      await Effect.runPromise(service.buildSuite(suiteName, classes));

      expect(query).toHaveBeenCalledWith(
        "SELECT Id FROM ApexClass WHERE Name = 'ExampleTest' AND (NamespacePrefix = null OR NamespacePrefix = '') LIMIT 1"
      );
      expect(query).toHaveBeenCalledWith(
        "SELECT Id FROM ApexClass WHERE Name = 'PackagedTest' AND NamespacePrefix = 'pkg' LIMIT 1"
      );
      expect(requestPost).toHaveBeenCalledExactlyOnceWith(membershipPath, {
        ApexClassId: packagedClassId,
        ApexTestSuiteId: suiteId
      });
    });

    it.each([suitePath, membershipPath])('reports a rejected create at %s', async path => {
      const { service, query, requestPost } = await makeService();
      query
        .mockResolvedValueOnce(path === suitePath ? page([]) : builtSuite)
        .mockResolvedValueOnce(page([]))
        .mockResolvedValue(page([{ Id: classId }]));
      requestPost.mockResolvedValue({
        success: false,
        errors: [{ statusCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Create rejected', fields: [] }]
      });

      expect(await Effect.runPromise(service.buildSuite(suiteName, ['ExampleTest']).pipe(Effect.flip))).toMatchObject({
        _tag: 'ApexToolingMutationError',
        operation: 'buildSuite',
        message: 'Tooling buildSuite returned errors: Create rejected'
      });
      expect(requestPost.mock.calls.map(([endpoint]) => endpoint)).toEqual([path]);
    });

    it('rejects a successful suite create with a non-suite ID', async () => {
      const { service, requestPost } = await makeService();
      requestPost.mockResolvedValue({ success: true, id: classId, errors: [] });

      expect(await Effect.runPromise(service.buildSuite(suiteName, ['ExampleTest']).pipe(Effect.flip))).toMatchObject({
        _tag: 'ApexResponseDecodeError',
        operation: 'buildSuite',
        message: 'Invalid Tooling mutation response'
      });
      expect(requestPost).toHaveBeenCalledExactlyOnceWith(suitePath, { TestSuiteName: suiteName });
    });

    it.each([suitePath, membershipPath])('stops before %s when the default org changes after lookup', async path => {
      const { service, query, requestPost, switchOrg } = await makeService();
      query.mockImplementation(async soql => {
        if (soql.includes('FROM ApexTestSuite')) {
          if (path === membershipPath) return builtSuite;
          await switchOrg();
        }
        if (soql.includes('FROM ApexClass')) {
          await switchOrg();
          return page([{ Id: classId }]);
        }
        return page([]);
      });

      expect(await Effect.runPromise(service.buildSuite(suiteName, ['ExampleTest']).pipe(Effect.flip))).toMatchObject({
        _tag: 'ApexOperationError',
        operation: 'buildSuite',
        message: 'Target org changed'
      });
      expect(requestPost).not.toHaveBeenCalled();
    });

    it('stops additional membership writes when the default org changes during a create', async () => {
      const { service, query, requestPost, switchOrg } = await makeService();
      query
        .mockResolvedValueOnce(builtSuite)
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page([{ Id: classId }]))
        .mockResolvedValueOnce(page([{ Id: packagedClassId }]));
      requestPost.mockImplementationOnce(async () => {
        await switchOrg();
        return { success: true, id: membershipId, errors: [] };
      });

      expect(await Effect.runPromise(service.buildSuite(suiteName, classes).pipe(Effect.flip))).toMatchObject({
        _tag: 'ApexOperationError',
        operation: 'buildSuite',
        message: 'Target org changed'
      });
      expect(requestPost).toHaveBeenCalledExactlyOnceWith(membershipPath, {
        ApexClassId: classId,
        ApexTestSuiteId: suiteId
      });
    });
  });

  it.each([false, true])(
    'runs selected synchronous methods and writes results with coverage %s',
    async codeCoverage => {
      const { service, request, query } = await makeService();
      const logId = '07L3t0000000001';
      const coveredClass = { Id: '01p3t0000000002', Name: 'Example' };
      const coverage = { coveredLines: [1, 2], uncoveredLines: [3] };
      query.mockImplementation(async soql => {
        if (soql.includes('FROM ApexCodeCoverageAggregate'))
          return page([
            { ApexClassOrTrigger: coveredClass, NumLinesCovered: 2, NumLinesUncovered: 1, Coverage: coverage }
          ]);
        if (soql.includes('FROM ApexCodeCoverage'))
          return page([
            {
              ApexTestClassId: classId,
              ApexClassOrTrigger: coveredClass,
              TestMethodName: 'fails',
              NumLinesCovered: 2,
              NumLinesUncovered: 1,
              Coverage: coverage
            }
          ]);
        if (soql.includes('FROM ApexOrgWideCoverage')) return page([{ PercentCovered: 67 }]);
        return page([]);
      });
      request.mockResolvedValue({
        apexLogId: logId,
        numFailures: 1,
        numTestsRun: 1,
        totalTime: 10,
        successes: [],
        failures: [
          {
            id: classId,
            name: 'ExampleTest',
            methodName: 'fails',
            namespace: null,
            seeAllData: false,
            time: 10,
            type: 'Exception',
            message: 'expected failure'
          }
        ]
      });
      const payload = await Effect.runPromise(
        service.buildSyncPayload({
          testLevel: 'RunSpecifiedTests',
          tests: 'ExampleTest.fails',
          skipCodeCoverage: !codeCoverage
        })
      );
      const result = await Effect.runPromise(service.runTestSynchronous(payload, codeCoverage));
      expect(JSON.parse(request.mock.calls[0][0].body)).toEqual({
        tests: [{ className: 'ExampleTest', testMethods: ['fails'] }],
        testLevel: 'RunSpecifiedTests',
        skipCodeCoverage: !codeCoverage
      });
      expect(result.summary).toMatchObject({ testsRan: 1, failing: 1, outcome: 'Failed' });
      expect(result.tests).toMatchObject([{ fullName: 'ExampleTest.fails', apexLogId: logId, outcome: 'Fail' }]);
      expect(result.summary.orgWideCoverage).toBe(codeCoverage ? '67%' : undefined);
      expect(result.tests[0].perClassCoverage?.[0].coverage).toEqual(codeCoverage ? coverage : undefined);
      const directory = await mkdtemp(join(tmpdir(), 'apex-sync-service-'));
      try {
        await Effect.runPromise(
          service.writeResultFiles(result, URI.file(directory), { resultFormats: ['json'] }, { codeCoverage })
        );
        const written = JSON.parse(
          await readFile(join(directory, 'test-result-default.json'), 'utf8')
        ) as typeof result;
        expect(written.tests).toMatchObject([{ fullName: 'ExampleTest.fails', apexLogId: logId, outcome: 'Fail' }]);
        expect(written.summary.orgWideCoverage).toBe(codeCoverage ? '67%' : undefined);
      } finally {
        await rm(directory, { recursive: true });
      }
    }
  );

  it.each([null, ''])('normalizes namespace %j and setup time in streamed results', async namespacePrefix => {
    const { service, update } = await makeService(namespacePrefix);
    const events = await runWithPollingClock(
      service
        .runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' })
        .pipe(Effect.flatMap(run => Stream.runCollect(run.stream)))
    );
    expect(events.map(event => event._tag)).toEqual(['Progress', 'Result']);
    expect(events.map(event => event.snapshot.tests[0].fullName)).toEqual(['ExampleTest.fails', 'ExampleTest.fails']);
    expect(events[0].snapshot.tests[0].diagnostic).toBeUndefined();
    expect(events[1].snapshot.tests[0].diagnostic?.exceptionMessage).toContain('final diagnostic');
    expect(events[1].snapshot.summary.commandTimeInMs).toBe(2000);
    expect(events.map(event => event.snapshot.summary.testSetupTimeInMs)).toEqual([undefined, undefined]);
    expect(events.every(event => !('namespacePrefix' in event.snapshot.tests[0].apexClass))).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['Pass', 'Error'])('normalizes Flow outcome %j and empty namespace', async outcome => {
    const { service } = await makeService('', true, outcome);
    const result = await runWithPollingClock(
      service.runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' }).pipe(
        Effect.flatMap(run => Stream.runLast(run.stream)),
        Effect.map(Option.map(event => event.snapshot))
      )
    );
    const tests = Option.getOrUndefined(result)?.tests;
    expect(tests?.[0].apexClass).toEqual({ name: 'ExampleFlow', fullName: 'ExampleFlow' });
    expect(tests?.[0].outcome).toBe(outcome === 'Error' ? 'Fail' : 'Pass');
    expect(tests?.[0].runTime).toBe(23);
    expect(tests?.[0].diagnostic?.exceptionMessage).toBe(
      outcome === 'Error' ? 'Flow fault\nFlow assertion failed' : undefined
    );
  });

  it('does not silently omit Flow results with no outcome', async () => {
    const { service } = await makeService('', true, null);
    await expect(
      Effect.runPromise(
        Effect.scoped(
          service
            .runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' })
            .pipe(Effect.flatMap(run => Stream.runDrain(run.stream)))
        )
      )
    ).rejects.toThrow();
  });

  it('preserves unnamed Apex failures in progress and final results', async () => {
    const { service } = await makeService('example', false, 'Pass', null);
    const events = await runWithPollingClock(
      service
        .runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' })
        .pipe(Effect.flatMap(run => Stream.runCollect(run.stream)))
    );
    expect(events).toHaveLength(2);
    expect(events.map(event => event.snapshot.tests)).toEqual([
      [expect.objectContaining({ fullName: 'example.ExampleTest', outcome: 'Fail', methodName: undefined })],
      [
        expect.objectContaining({
          fullName: 'example.ExampleTest',
          outcome: 'Fail',
          methodName: undefined,
          message: 'final diagnostic'
        })
      ]
    ]);
    expect(events[1].snapshot.summary.failing).toBe(1);
  });

  it('interrupts a pending snapshot before starting method or coverage queries and aborts the org run', async () => {
    const { service, update, query } = await makeService();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const originalQuery = query.getMockImplementation()!;
    query.mockImplementation(async soql => {
      if (soql.includes('FROM ApexTestRunResult')) {
        started.resolve();
        await release.promise;
      }
      return originalQuery(soql);
    });
    const fiber = Effect.runFork(
      Effect.scoped(
        service
          .runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' }, true)
          .pipe(Effect.flatMap(run => Stream.runDrain(run.stream)))
      )
    );
    await started.promise;
    await Effect.runPromise(Fiber.interrupt(fiber));
    release.resolve();
    await release.promise;
    expect(
      query.mock.calls
        .map(([soql]) => soql)
        .filter(soql => /FROM (ApexTestResult|FlowTestResult|ApexCodeCoverage)/.test(soql))
    ).toEqual([]);
    expect(update).toHaveBeenCalledWith('ApexTestQueueItem', [{ Id: queueId, Status: 'Aborted' }], {
      allOrNone: false,
      allowRecursive: true
    });
  });

  it('aborts the submitted org run when its owning scope closes before completion', async () => {
    const { service, update } = await makeService();
    await Effect.runPromise(Effect.scoped(service.runTestAsynchronous({ testLevel: 'RunAllTestsInOrg' })));
    expect(update).toHaveBeenCalledWith('ApexTestQueueItem', [{ Id: queueId, Status: 'Aborted' }], {
      allOrNone: false,
      allowRecursive: true
    });
  });

  it('writes apex-node result files using filesystem paths, not file URI strings', async () => {
    const { service } = await makeService();
    const directory = await mkdtemp(join(tmpdir(), 'apex-service-'));
    try {
      await Effect.runPromise(service.writeResultFiles({ testRunId }, URI.file(directory), {}));
      expect(await readFile(join(directory, 'test-run-id.txt'), 'utf8')).toBe(testRunId);
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});
