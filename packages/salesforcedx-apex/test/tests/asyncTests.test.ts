/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type Connection, Logger } from '@salesforce/core';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import * as sinon from 'sinon';
import { TestService, type OutputDirConfig, type ApexTestProgressReporter, CancellationTokenSource } from '../../src';
import {
  type AsyncTestConfiguration,
  type ApexTestQueueItem,
  type ApexTestResult,
  type ApexTestQueueItemRecord,
  type TestRunIdResult
} from '../../src/tests/apiTypes';
import { fail } from 'node:assert';
import { nls } from '../../src/i18n';
import {
  codeCoverageQueryResult,
  mixedPerClassCodeCoverage,
  mixedTestResults,
  missingTimeTestData,
  testResultData,
  testRunId,
  testStartTime,
  diagnosticFailure,
  diagnosticResult,
  skippedTestData,
  flowTestResultData
} from '../testData';
import { join } from 'node:path';
import * as diagnosticUtil from '../../src/tests/diagnosticUtil';
import { AsyncTests } from '../../src/tests/asyncTests';
import { QUERY_RECORD_LIMIT } from '../../src/tests/constants';
import { Duration } from '@salesforce/kit';
import { FileOutput } from '../../src/effect/fileOutput';
import { writeResultFiles } from '../../src/effect/writeResultFiles';

vi.mock(import('../../src/tests/diagnosticUtil'), async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, formatTestErrors: vi.fn(actual.formatTestErrors) };
});
let mockConnection: Connection;
let toolingRequestStub: sinon.SinonStub;
let retrieveMaxApiVersionStub: sinon.SinonStub;
const testData = new MockTestOrgData();
const formatTestErrorsMock = vi.mocked(diagnosticUtil.formatTestErrors);
const pollResponse: ApexTestQueueItem = {
  done: true,
  totalSize: 1,
  records: [
    {
      Id: '7092M000000Vt94QAC',
      Status: 'Completed',
      ApexClassId: '01p2M00000O6tXZQAZ',
      TestRunResultId: '05m2M000000TgYuQAK'
    }
  ]
};

const flowQueryResult = {
  done: true,
  totalSize: 1,
  records: [
    {
      Id: '2hUxx00000F2Xx6UAF',
      ApexTestQueueItemId: '7092M000000Vt95QAC',
      Result: 'Pass',
      TestStartDateTime: '2023-01-01T10:00:00.000+0000',
      TestEndDateTime: '2023-01-01T10:00:00.002+0000',
      FlowTest: {
        DeveloperName: 'FlowName_FlowTestName'
      },
      FlowDefinition: {
        DeveloperName: 'FlowName',
        NamespacePrefix: ''
      }
    }
  ]
};

const completedSummary = {
  done: true,
  totalSize: 1,
  records: [{ Status: 'Completed', StartTime: testStartTime, TestTime: 2 }]
};

const flowQueue = {
  done: true,
  totalSize: 1,
  records: [{ Id: flowQueryResult.records[0].ApexTestQueueItemId, Status: 'Completed', ApexClassId: null }]
};

describe('Run Apex tests asynchronously', () => {
  const $$ = new TestContext();

  beforeEach(async () => {
    await $$.stubAuths(testData);
    mockConnection = await testData.getConnection();
    $$.SANDBOX.stub(mockConnection, 'getAuthInfoFields').returns({
      ...mockConnection.getAuthInfoFields(),
      orgId: '00Dxx0000000001AAA'
    });
    retrieveMaxApiVersionStub = $$.SANDBOX.stub(mockConnection, 'retrieveMaxApiVersion').resolves('61.0');
    $$.SANDBOX.stub(mockConnection, 'instanceUrl').get(() => 'https://na139.salesforce.com');
    $$.SANDBOX.stub(mockConnection, 'getApiVersion').returns('61.0');
    testResultData.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
    testResultData.summary.username = mockConnection.getUsername() ?? '';
    toolingRequestStub = $$.SANDBOX.stub(mockConnection.tooling, 'request');
    formatTestErrorsMock.mockClear();
  });

  it.each([{ classids: '001000000000001AAA' }, { suiteids: '01p000000000001AAA' }])(
    'rejects an invalid ID list before submitting the test run',
    async idOptions => {
      const asyncTestSrv = new AsyncTests(mockConnection);

      await expect(
        asyncTestSrv.runTests({ testLevel: 'RunSpecifiedTests', ...idOptions }, false, true)
      ).rejects.toThrow();
      expect(toolingRequestStub.notCalled).toBe(true);
    }
  );

  it('should run a successful test', async () => {
    const requestOptions: AsyncTestConfiguration = {
      classNames: 'TestSample',
      testLevel: 'RunSpecifiedTests'
    };

    const testAsyncRequest = {
      method: 'POST',
      url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
      body: JSON.stringify(requestOptions),
      headers: { 'content-type': 'application/json' }
    };

    toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

    $$.SANDBOX.stub(mockConnection.tooling, 'query')
      .onFirstCall()
      .resolves({
        done: true,
        totalSize: 1,
        records: [{ Status: 'Completed', ClassesCompleted: 1, ClassesEnqueued: 1 }]
      })
      .onSecondCall()
      .resolves(flowQueue)
      .onThirdCall()
      .resolves(completedSummary)
      .onCall(3)
      .resolves(flowQueryResult);

    const testSrv = new TestService(mockConnection);
    const report = $$.SANDBOX.stub();

    const testResult = await testSrv.runTestAsynchronous(
      requestOptions,
      false,
      false,
      { report },
      undefined,
      Duration.minutes(2)
    );
    expect(testResult).toMatchObject({
      summary: { testRunId, outcome: 'Passed', testsRan: 1 },
      tests: [{ category: 'Flow', fullName: 'FlowName.FlowName_FlowTestName' }]
    });
    sinon.assert.calledWith(report, {
      type: 'PollingClientProgress',
      value: 'pollingProcessingTestRun',
      message: nls.localize('pollingProcessingTestRun', testRunId),
      testRunId,
      classesCompleted: 1,
      classesEnqueued: 1
    });
    sinon.assert.calledWith(report, {
      type: 'FormatTestResultProgress',
      value: 'retrievingTestRunSummary',
      message: nls.localize('retrievingTestRunSummary')
    });
  });

  it('rejects a missing summary for a completed run with progress and no cancellation', async () => {
    toolingRequestStub.resolves(testRunId);
    const query = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({ done: true, totalSize: 0, records: [] });
    query.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [{ Status: 'Completed', ClassesCompleted: 1, ClassesEnqueued: 1 }]
    });
    query.onSecondCall().resolves(flowQueue);

    const report = $$.SANDBOX.stub();
    const testSrv = new TestService(mockConnection);
    await expect(testSrv.runTestAsynchronous({ testLevel: 'RunLocalTests' }, false, false, { report })).rejects.toThrow(
      nls.localize('noTestResultSummary', testRunId)
    );
    sinon.assert.calledWithMatch(report, { value: 'retrievingTestRunSummary' });
  });

  it('returns the submitted run ID without querying or aborting an enqueued run', async () => {
    const query = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    const update = $$.SANDBOX.stub(mockConnection.tooling, 'update');
    toolingRequestStub.resolves(testRunId);
    const options = {
      testLevel: 'RunSpecifiedTests',
      classids: '01p000000000001,01p000000000002',
      exitOnTestRunId: true
    } as const;

    await expect(new AsyncTests(mockConnection).runTests(options, false, true)).resolves.toEqual({ testRunId });

    sinon.assert.calledWithMatch(toolingRequestStub, { body: JSON.stringify(options) });
    sinon.assert.notCalled(query);
    sinon.assert.notCalled(update);
  });

  it('should throw an error on refresh token issue', async () => {
    const requestOptions: AsyncTestConfiguration = {
      classNames: 'TestSample',
      testLevel: 'RunSpecifiedTests'
    };
    const testAsyncRequest = {
      method: 'POST',
      url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
      body: JSON.stringify(requestOptions),
      headers: {
        'content-type': 'application/json'
      }
    };
    toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

    $$.SANDBOX.stub(mockConnection.tooling, 'query').rejects(new Error('No access token'));

    const testSrv = new TestService(mockConnection);
    try {
      await testSrv.runTestAsynchronous(requestOptions, false, false, undefined, undefined, Duration.minutes(2));
      fail('Expected an error to be thrown');
    } catch (error) {
      expect(error.message).toBe('No access token');
    }
  });

  describe('query response contracts', () => {
    const apexRecord = {
      Id: '07M000000000001',
      QueueItemId: '709000000000001',
      MethodName: null,
      AsyncApexJobId: null,
      Outcome: 'CompileFail',
      RunTime: null,
      ApexLogId: null,
      ApexClass: { Name: 'ExampleTest' }
    };
    const flowRecord = {
      Id: '2hU000000000001',
      ApexTestQueueItemId: '709000000000002',
      Result: 'Error',
      FlowTest: { DeveloperName: 'ExampleFlowTest' },
      FlowDefinition: { DeveloperName: 'ExampleFlow' },
      TestStartDateTime: null,
      TestEndDateTime: null
    };

    it('normalizes Apex null fields and builds canonical results without mutating the wire response', async () => {
      const record = { ...apexRecord, ApexClass: { Name: 'ExampleTest', NamespacePrefix: 'ns' } };
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({ done: true, totalSize: 99, records: [record] });

      const [result] = await new AsyncTests(mockConnection).getApexTestResults(['709000000000001'], false);

      expect(result).toEqual({
        done: true,
        totalSize: 1,
        category: 'Apex',
        records: [
          {
            Id: apexRecord.Id,
            QueueItemId: apexRecord.QueueItemId,
            Outcome: 'CompileFail',
            RunTime: 0,
            ApexLogId: null,
            ApexClass: { Name: 'ExampleTest', NamespacePrefix: 'ns', FullName: 'ns.ExampleTest' }
          }
        ]
      });
      expect(record).not.toHaveProperty('ApexClass.FullName');
      expect(record.RunTime).toBeNull();
    });

    it.each([
      ['2023-01-01T10:00:00.000+0000', '2023-01-01T12:00:00.002+0200', 2],
      ['2023-01-01T10:00:00.000Z', '2023-01-01T10:00:05.000Z', 5000],
      ['2023-01-01T10:00:00.000+0000', '2023-01-01T10:00:00.000+0000', 0],
      ['2023-01-01T10:00:00.000+0000', null, 0],
      ['2023-01-01T10:00:00.000+0000', 'invalid', 0]
    ])('reports Flow elapsed milliseconds from %s to %s', async (start, end, elapsed) => {
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: [{ ...flowRecord, TestStartDateTime: start, TestEndDateTime: end }]
      });

      const [result] = await new AsyncTests(mockConnection).getFlowTestResults(['709000000000002']);

      expect(result.records[0].RunTime).toBe(elapsed);
    });

    it('normalizes Flow namespace, runtime, timestamps, and Error outcomes', async () => {
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({ done: true, totalSize: 99, records: [flowRecord] });

      const [result] = await new AsyncTests(mockConnection).getFlowTestResults(['709000000000002']);

      expect(result).toMatchObject({ done: true, totalSize: 1, category: 'Flow' });
      expect(result.records[0]).toMatchObject({
        Outcome: 'Fail',
        RunTime: 0,
        MethodName: 'ExampleFlowTest',
        ApexClass: { Name: 'ExampleFlow', NamespacePrefix: null, FullName: 'ExampleFlow' }
      });
      expect(result.records[0].TestTimestamp).toBeUndefined();
    });

    it.each([
      { Id: 'not-an-id' },
      { Outcome: 'Unknown' },
      { RunTime: 1.5 },
      { MethodName: 42 },
      { ApexClass: { Name: 42 } }
    ])('rejects malformed Apex records: %j', async fields => {
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: [{ ...apexRecord, ...fields }]
      });

      await expect(new AsyncTests(mockConnection).getApexTestResults(['709000000000001'], false)).rejects.toMatchObject(
        {
          _tag: 'ApexResponseDecodeError',
          operation: 'getApexTestResults'
        }
      );
    });

    it.each([{ Id: 'not-an-id' }, { Result: 'Unknown' }, { FlowTest: null }])(
      'rejects malformed Flow records: %j',
      async fields => {
        $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
          done: true,
          totalSize: 1,
          records: [{ ...flowRecord, ...fields }]
        });

        await expect(new AsyncTests(mockConnection).getFlowTestResults(['709000000000002'])).rejects.toMatchObject({
          _tag: 'ApexResponseDecodeError',
          operation: 'getFlowTestResults'
        });
      }
    );

    it.each(['Apex', 'Flow'] as const)(
      'follows %s continuation pages and counts the collected records',
      async category => {
        const record = category === 'Apex' ? apexRecord : flowRecord;
        $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
          done: false,
          totalSize: 99,
          records: [record],
          nextRecordsUrl: '/next'
        });
        const queryMore = $$.SANDBOX.stub(mockConnection.tooling, 'queryMore').resolves({
          done: true,
          totalSize: 99,
          records: [record]
        });
        const tests = new AsyncTests(mockConnection);
        const [result] =
          category === 'Apex'
            ? await tests.getApexTestResults(['709000000000001'], false)
            : await tests.getFlowTestResults(['709000000000002']);

        expect(result).toMatchObject({ done: true, totalSize: 2, category });
        expect(result.records).toHaveLength(2);
        expect(queryMore.calledOnceWithExactly('/next')).toBe(true);
      }
    );

    it.each(['Apex', 'Flow'] as const)(
      'defaults omitted %s page records to an empty canonical result',
      async category => {
        // The wire decoder intentionally accepts omitted fields beyond jsforce's static contract.
        $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
          totalSize: 0
        } as Awaited<ReturnType<typeof mockConnection.tooling.query>>);
        const tests = new AsyncTests(mockConnection);

        await expect(
          category === 'Apex'
            ? tests.getApexTestResults(['709000000000001'], false)
            : tests.getFlowTestResults(['709000000000002'])
        ).resolves.toEqual([{ done: true, totalSize: 0, records: [], category }]);
      }
    );

    it.each(['Apex', 'Flow'] as const)('rejects a %s continuation page without a URL', async category => {
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: false,
        totalSize: 1,
        records: [category === 'Apex' ? apexRecord : flowRecord]
      });
      const queryMore = $$.SANDBOX.stub(mockConnection.tooling, 'queryMore');
      const tests = new AsyncTests(mockConnection);

      await expect(
        category === 'Apex'
          ? tests.getApexTestResults(['709000000000001'], false)
          : tests.getFlowTestResults(['709000000000002'])
      ).rejects.toMatchObject({ _tag: 'ApexResponseDecodeError' });
      expect(queryMore.notCalled).toBe(true);
    });

    it.each(['runTests', 'reportAsyncResults'] as const)('validates raw queue records in %s', async operation => {
      toolingRequestStub.resolves(testRunId);
      $$.SANDBOX.stub(mockConnection.tooling, 'query')
        .onFirstCall()
        .resolves({
          done: true,
          totalSize: 1,
          records: [
            {
              Status: 'Completed',
              StartTime: testStartTime,
              ClassesCompleted: 1,
              ClassesEnqueued: 1
            }
          ]
        })
        .onSecondCall()
        .resolves({
          done: true,
          totalSize: 1,
          records: [
            {
              ...pollResponse.records[0],
              Status: 'Unknown'
            }
          ]
        });
      const tests = new AsyncTests(mockConnection);

      await expect(
        operation === 'runTests'
          ? tests.runTests({ testLevel: 'RunSpecifiedTests', classNames: 'ExampleTest' })
          : tests.reportAsyncResults(testRunId)
      ).rejects.toThrow('Invalid query response');
    });
  });

  it.each([
    { status: 'Completed', outcome: 'Passed', elapsed: 2000 },
    { status: 'Preparing', outcome: 'Preparing', elapsed: 4000 }
  ])(
    'formats passing Flow tests from a $status run with the elapsed command time',
    async ({ status, outcome, elapsed }) => {
      flowTestResultData.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
      flowTestResultData.summary.username = mockConnection.getUsername() ?? '';
      const asyncTestSrv = new AsyncTests(mockConnection);
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');

      // First call - test run summary
      mockToolingQuery.onFirstCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            AsyncApexJobId: testRunId,
            Status: status,
            StartTime: testStartTime,
            TestTime: null,
            UserId: '005xx000000abcDAAU'
          }
        ]
      });

      mockToolingQuery.onSecondCall().resolves(flowQueryResult);

      const runResult = await asyncTestSrv.checkRunStatus(testRunId);
      const pollResponseForFlowTest: ApexTestQueueItem = {
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '7092M000000Vt95QAC',
            Status: 'Completed',
            ApexClassId: null,
            TestRunResultId: '05m2M000000TgYuQAK'
          }
        ]
      };
      const now = Date.parse(testStartTime);
      $$.SANDBOX.stub(Date, 'now').returns(now);
      const getTestResultData = await asyncTestSrv.formatAsyncResults(
        { queueItem: pollResponseForFlowTest, runId: testRunId },
        now - elapsed,
        true,
        runResult.testRunSummary
      );

      let summaryQuery = 'SELECT AsyncApexJobId, Status, ClassesCompleted, ClassesEnqueued, ';
      summaryQuery += 'MethodsEnqueued, StartTime, EndTime, TestTime, TestSetupTime, UserId ';
      summaryQuery += `FROM ApexTestRunResult WHERE AsyncApexJobId = '${testRunId}'`;
      expect(mockToolingQuery.getCall(0).args[0]).toBe(summaryQuery);

      let testResultQuery =
        'SELECT Id, ApexTestQueueItemId, Result, TestStartDateTime,TestEndDateTime, FlowTest.DeveloperName, ';
      testResultQuery += 'FlowDefinition.DeveloperName, FlowDefinition.NamespacePrefix ';
      testResultQuery += `FROM FlowTestResult WHERE ApexTestQueueItemId IN ('${pollResponseForFlowTest.records[0].Id}')`;
      expect(mockToolingQuery.getCall(1).args[0]).toBe(testResultQuery);
      expect(mockToolingQuery.callCount).toBe(2);
      expect(getTestResultData).toEqual({
        ...flowTestResultData,
        summary: { ...flowTestResultData.summary, outcome, commandTimeInMs: elapsed },
        tests: [{ ...flowTestResultData.tests[0], queueItemId: pollResponseForFlowTest.records[0].Id }]
      });
      expect(getTestResultData.tests[0]).not.toHaveProperty('asyncApexJobId');
      expect(getTestResultData.tests[0]).not.toHaveProperty('apexLogId');
      expect(getTestResultData.tests[0].apexClass).not.toHaveProperty('id');
    }
  );

  it('should return correct summary outcome for single skipped test', async () => {
    skippedTestData.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
    skippedTestData.summary.username = mockConnection.getUsername() ?? '';
    const asyncTestSrv = new AsyncTests(mockConnection);
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          TestSetupTime: null,
          UserId: '005xx000000abcDAAU',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: null,
          Message: null,
          MethodName: 'testLoggerLog',
          Outcome: 'Skip',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          RunTime: null,
          TestTimestamp: '3'
        }
      ]
    });

    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const testResultData = await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      false,
      runResult.testRunSummary
    );

    expect(testResultData).toEqual({
      ...skippedTestData,
      summary: { ...skippedTestData.summary, commandTimeInMs: expect.any(Number) }
    });
    expect(testResultData.summary.testSetupTimeInMs).toBeUndefined();
  });

  it('preserves an Apex failure without a method name', async () => {
    const asyncTestSrv = new AsyncTests(mockConnection);
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: 10,
          UserId: '005xx000000abcDAAU',
          QueueItemId: '7092M000000Vt94QAC',
          MethodName: null,
          Outcome: 'Fail',
          Message: 'Class-level failure',
          ApexLogId: null,
          ApexClass: { Name: 'ExampleTest', NamespacePrefix: 'example' },
          RunTime: 10
        }
      ]
    });
    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const result = await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      false,
      runResult.testRunSummary
    );
    expect(result.tests).toEqual([
      expect.objectContaining({
        fullName: 'example.ExampleTest',
        methodName: undefined,
        outcome: 'Fail',
        message: 'Class-level failure'
      })
    ]);
    expect(result.summary.failing).toBe(1);
  });

  it('should return formatted test results', async () => {
    missingTimeTestData.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
    missingTimeTestData.summary.username = mockConnection.getUsername() ?? '';
    const asyncTestSrv = new AsyncTests(mockConnection);
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: null,
          Message: null,
          MethodName: 'testLoggerLog',
          Outcome: 'Pass',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          RunTime: null,
          TestTimestamp: '3'
        }
      ]
    });

    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const getTestResultData = await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      undefined,
      runResult.testRunSummary
    );

    expect(getTestResultData).toEqual({
      ...missingTimeTestData,
      summary: { ...missingTimeTestData.summary, commandTimeInMs: expect.any(Number) }
    });
  });

  it('should report progress when checking test summary for run', async () => {
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU'
        }
      ]
    });
    mockToolingQuery.onSecondCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: null,
          Message: null,
          AsyncApexJobId: testRunId,
          MethodName: 'testLoggerLog',
          Outcome: 'Pass',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          RunTime: null,
          TestTimestamp: '3'
        }
      ]
    } as unknown as ApexTestResult);
    const reportStub = $$.SANDBOX.stub();
    const progressReporter: ApexTestProgressReporter = {
      report: reportStub
    };

    await asyncTestSrv.checkRunStatus(testRunId, progressReporter);

    sinon.assert.calledOnce(reportStub);
    sinon.assert.calledWith(reportStub, {
      type: 'FormatTestResultProgress',
      value: 'retrievingTestRunSummary',
      message: nls.localize('retrievingTestRunSummary')
    });
  });

  it('should return formatted test results with diagnostics', async () => {
    diagnosticResult.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
    diagnosticResult.summary.username = mockConnection.getUsername() ?? '';
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU'
        }
      ]
    });
    mockToolingQuery.onSecondCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: 'Class.LIFXControllerTest.makeData: line 6, column 1',
          Message: 'System.AssertException: Assertion Failed',
          AsyncApexJobId: testRunId,
          MethodName: 'testLoggerLog',
          Outcome: 'Fail',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          RunTime: null,
          TestTimestamp: '3'
        }
      ]
    } as unknown as ApexTestResult);

    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const getTestResultData = await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      false,
      runResult.testRunSummary
    );

    expect(getTestResultData).toEqual({
      ...diagnosticResult,
      summary: { ...diagnosticResult.summary, commandTimeInMs: expect.any(Number) }
    });
  });

  it('should return failed test results with missing error info', async () => {
    diagnosticFailure.summary.orgId = mockConnection.getAuthInfoFields().orgId ?? '';
    diagnosticFailure.summary.username = mockConnection.getUsername() ?? '';
    delete diagnosticFailure.tests[0].diagnostic!.className;
    delete diagnosticFailure.tests[0].diagnostic!.exceptionStackTrace;
    delete diagnosticFailure.tests[0].stackTrace;
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU'
        }
      ]
    });

    mockToolingQuery.onSecondCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: undefined,
          Message: 'System.AssertException: Assertion Failed',
          AsyncApexJobId: testRunId,
          MethodName: 'testLoggerLog',
          Outcome: 'Fail',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          RunTime: null,
          TestTimestamp: '3'
        }
      ]
    } as unknown as ApexTestResult);

    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const getTestResultData = await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      false,
      runResult.testRunSummary
    );

    expect(getTestResultData).toEqual({
      ...diagnosticFailure,
      summary: { ...diagnosticFailure.summary, commandTimeInMs: expect.any(Number) }
    });
  });

  it('should return an error if no test results are found', async () => {
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });

    try {
      const runResult = await asyncTestSrv.checkRunStatus(testRunId);
      await asyncTestSrv.formatAsyncResults(
        { queueItem: pollResponse, runId: testRunId },
        Date.now(),
        false,
        runResult.testRunSummary
      );
      fail('Test should have thrown an error');
    } catch (e) {
      expect(e.message).toBe(nls.localize('noTestResultSummary', testRunId));
    }
  });

  it('rejects malformed summary pagination even if the page has a valid record', async () => {
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({ ...completedSummary, done: false });

    await expect(new AsyncTests(mockConnection).checkRunStatus(testRunId)).rejects.toThrow(
      nls.localize('noTestResultSummary', testRunId)
    );
  });

  it('rejects duplicate summaries across pages', async () => {
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
      ...completedSummary,
      done: false,
      totalSize: 2,
      nextRecordsUrl: '/summary'
    });
    const queryMore = $$.SANDBOX.stub(mockConnection.tooling, 'queryMore').resolves(completedSummary);

    await expect(new AsyncTests(mockConnection).checkRunStatus(testRunId)).rejects.toThrow(
      nls.localize('noTestResultSummary', testRunId)
    );
    sinon.assert.calledOnceWithExactly(queryMore, '/summary');
  });

  it('rejects invalid user IDs in queried and caller-provided summaries', async () => {
    const invalidUserId = '001xx000000abcDAAU';
    $$.SANDBOX.stub(mockConnection.tooling, 'query')
      .onFirstCall()
      .resolves({ ...completedSummary, records: [{ ...completedSummary.records[0], UserId: invalidUserId }] })
      .onSecondCall()
      .resolves({ ...completedSummary, records: [{ ...completedSummary.records[0], UserId: null }] });
    const tests = new AsyncTests(mockConnection);

    await expect(tests.checkRunStatus(testRunId)).rejects.toThrow(nls.localize('noTestResultSummary', testRunId));

    const { testRunSummary } = await tests.checkRunStatus(testRunId);
    expect(testRunSummary.UserId).toBeNull();
    await expect(
      tests.formatAsyncResults({ queueItem: pollResponse, runId: testRunId }, Date.now(), false, {
        ...testRunSummary,
        UserId: invalidUserId
      })
    ).rejects.toThrow(/\^005/);
  });

  it('should return an error if invalid test run id was provided', async () => {
    const invalidId = '000000xxxxx';
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });

    try {
      await asyncTestSrv.checkRunStatus(invalidId);
      fail('Test should have thrown an error');
    } catch (e) {
      expect(e.message).toBe('Expected a string matching the RegExp ^[a-zA-Z0-9]{15}([A-Z0-9]{3})?$');
      expect(mockToolingQuery.notCalled).toBe(true);
    }
  });

  it('should return an error if invalid test run id prefix was provided', async () => {
    const invalidId = '708000000xxxxxx';
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });

    try {
      await asyncTestSrv.checkRunStatus(invalidId);
      fail('Test should have thrown an error');
    } catch (e) {
      expect(e.message).toBe('Expected a string matching the RegExp ^707[a-zA-Z0-9]{12}([A-Z0-9]{3})?$');
      expect(mockToolingQuery.notCalled).toBe(true);
    }
  });

  it('should return formatted test results with code coverage', async () => {
    const asyncTestSrv = new AsyncTests(mockConnection);
    const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');

    // First call - test run summary
    mockToolingQuery.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU'
        }
      ]
    });

    // Second call - test results
    mockToolingQuery.onSecondCall().resolves({
      done: true,
      totalSize: 6,
      records: mixedTestResults.map(result => ({
        ...result,
        ApexClass: {
          Id: result.ApexClass?.Id || '01pxx00000O6tXZQAZ',
          Name: result.ApexClass?.Name || 'TestLogger',
          FullName: result.ApexClass?.FullName || 't3st__TestLogger'
        }
      }))
    });

    mockToolingQuery.onCall(2).resolves(flowQueryResult);

    // Fourth call - per-class code coverage
    mockToolingQuery.onCall(3).resolves({
      done: true,
      totalSize: 3,
      records: mixedPerClassCodeCoverage.map(coverage => ({
        ...coverage,
        ApexClassOrTrigger: {
          Id: coverage.ApexClassOrTrigger?.Id || '01pxx00000O6tXZQAZ',
          Name: coverage.ApexClassOrTrigger?.Name || 'TestLogger'
        }
      }))
    });

    // Fifth call - code coverage aggregate
    mockToolingQuery.onCall(4).resolves({
      done: true,
      totalSize: 3,
      records: codeCoverageQueryResult.map(result => ({
        ...result,
        ApexClassOrTrigger: {
          Id: result.ApexClassOrTrigger?.Id || '01pxx00000O6tXZQAZ',
          Name: result.ApexClassOrTrigger?.Name || 'TestLogger'
        }
      }))
    });

    // Sixth call - org-wide coverage
    mockToolingQuery.onCall(5).resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          PercentCovered: '57'
        }
      ]
    });

    const runResult = await asyncTestSrv.checkRunStatus(testRunId);
    const getTestResultData = await asyncTestSrv.formatAsyncResults(
      {
        queueItem: {
          ...pollResponse,
          totalSize: 2,
          records: [
            ...pollResponse.records,
            { ...pollResponse.records[0], Id: flowQueryResult.records[0].ApexTestQueueItemId, ApexClassId: null }
          ]
        },
        runId: testRunId
      },
      Date.now(),
      true,
      runResult.testRunSummary
    );

    // verify summary data
    expect(getTestResultData.summary.failRate).toBe('29%');
    expect(getTestResultData.summary.testsRan).toBe(7);
    expect(getTestResultData.summary.orgId).toBe(mockConnection.getAuthInfoFields().orgId);
    expect(getTestResultData.summary.outcome).toBe('Failed');
    expect(getTestResultData.summary.passRate).toBe('57%');
    expect(getTestResultData.summary.skipRate).toBe('14%');
    expect(getTestResultData.summary.username).toBe(mockConnection.getUsername());
    expect(getTestResultData.summary.orgWideCoverage).toBe('57%');
    expect(getTestResultData.summary.testRunCoverage).toBe('66%');
    expect(getTestResultData.tests).toHaveLength(7);
    expect(getTestResultData.tests.at(-1)).toMatchObject({ category: 'Flow', outcome: 'Pass' });
    const coverageQuery = mockToolingQuery.getCall(3).args[0];
    expect(coverageQuery).toContain('FROM ApexCodeCoverage WHERE ApexTestClassId IN');
    expect(coverageQuery).not.toContain(flowQueryResult.records[0].ApexTestQueueItemId);
    expect(getTestResultData.codecoverage!).toHaveLength(3);
  });

  it('should report progress for aggregating code coverage', async () => {
    const asyncTestSrv = new AsyncTests(mockConnection);
    $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '07Mxx00000F2Xx6UAF',
          AsyncApexJobId: testRunId,
          Status: 'Completed',
          StartTime: testStartTime,
          TestTime: null,
          UserId: '005xx000000abcDAAU',
          QueueItemId: '7092M000000Vt94QAC',
          StackTrace: null,
          Message: null,
          MethodName: 'testLoggerLog',
          Outcome: 'Pass',
          ApexLogId: null,
          ApexClass: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger',
            NamespacePrefix: 't3st',
            FullName: 't3st__TestLogger'
          },
          ApexClassOrTrigger: {
            Id: '01pxx00000O6tXZQAZ',
            Name: 'TestLogger'
          },
          ApexTestClassId: '01pxx00000NnP2KQAV',
          NumLinesCovered: 10,
          NumLinesUncovered: 5,
          TestMethodName: 'testLoggerLog',
          PercentCovered: '57',
          RunTime: 8,
          TestTimestamp: '3',
          Coverage: {
            coveredLines: [1, 2, 3],
            uncoveredLines: [4, 5]
          }
        }
      ]
    });

    const reportStub = $$.SANDBOX.stub();
    const progressReporter: ApexTestProgressReporter = {
      report: reportStub
    };

    const runResult = await asyncTestSrv.checkRunStatus(testRunId, progressReporter);
    await asyncTestSrv.formatAsyncResults(
      { queueItem: pollResponse, runId: testRunId },
      Date.now(),
      true,
      runResult.testRunSummary,
      progressReporter
    );

    sinon.assert.calledTwice(reportStub);
    sinon.assert.calledWith(reportStub, {
      type: 'FormatTestResultProgress',
      value: 'retrievingTestRunSummary',
      message: nls.localize('retrievingTestRunSummary')
    });
    sinon.assert.calledWith(reportStub, {
      type: 'FormatTestResultProgress',
      value: 'queryingForAggregateCodeCoverage',
      message: nls.localize('queryingForAggregateCodeCoverage')
    });
  });

  describe('Check Query Limits', () => {
    const queryStart =
      'SELECT Id, QueueItemId, StackTrace, Message, RunTime, TestTimestamp, AsyncApexJobId, MethodName, Outcome, ApexLogId, IsTestSetup, ApexClass.Id, ApexClass.Name, ApexClass.NamespacePrefix FROM ApexTestResult WHERE QueueItemId IN ';

    const queueItemRecords: ApexTestQueueItemRecord[] = [];
    const queryIds: string[] = [];
    const maxRecordCount = 700;

    for (let i = 0; i < maxRecordCount; i++) {
      const record: ApexTestQueueItemRecord = {
        Id: `7092M000000Vt94QAC-${i}`,
        Status: 'Completed',
        ApexClassId: '01p2M00000O6tXZQAZ',
        TestRunResultId: '05m2M000000TgYuQAK'
      };
      queueItemRecords.push(record);
      queryIds.push(record.Id);
    }

    const testQueueItems: ApexTestQueueItem = {
      done: true,
      totalSize: maxRecordCount,
      records: queueItemRecords
    };

    it('should split into multiple queries if query is longer than char limit', async () => {
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: []
      });

      const asyncTestSrv = new AsyncTests(mockConnection);
      const result = await asyncTestSrv.getAsyncTestResults(testQueueItems);

      expect(mockToolingQuery.calledTwice).toBe(true);
      expect(result).toHaveLength(2);
    });

    it('should make a single api call if query is under char limit', async () => {
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: []
      });

      const asyncTestSrv = new AsyncTests(mockConnection);
      const result = await asyncTestSrv.getAsyncTestResults(pollResponse);

      expect(mockToolingQuery.calledOnce).toBe(true);
      expect(result).toHaveLength(1);
    });

    it('should format multiple queries correctly', async () => {
      const queryOneIds = queryIds.slice(0, QUERY_RECORD_LIMIT).join("','");
      const queryOne = `${queryStart}('${queryOneIds}')`;
      const queryTwoIds = queryIds.slice(QUERY_RECORD_LIMIT).join("','");
      const queryTwo = `${queryStart}('${queryTwoIds}')`;

      const testQueueItems: ApexTestQueueItem = {
        done: true,
        totalSize: maxRecordCount,
        records: queueItemRecords
      };

      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: []
      });

      const asyncTestSrv = new AsyncTests(mockConnection);
      const result = await asyncTestSrv.getAsyncTestResults(testQueueItems);

      expect(mockToolingQuery.calledTwice).toBe(true);
      expect(result).toHaveLength(2);
      expect(mockToolingQuery.calledWith(queryOne)).toBe(true);
      expect(mockToolingQuery.calledWith(queryTwo)).toBe(true);
    });

    it('should format query at query limit correctly', async () => {
      const queryOneIds = queryIds.slice(0, QUERY_RECORD_LIMIT).join("','");
      const queryOne = `${queryStart}('${queryOneIds}')`;

      const testQueueItems: ApexTestQueueItem = {
        done: true,
        totalSize: maxRecordCount,
        records: queueItemRecords
      };

      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: []
      });

      const asyncTestSrv = new AsyncTests(mockConnection);
      const result = await asyncTestSrv.getAsyncTestResults(testQueueItems);

      expect(mockToolingQuery.calledTwice).toBe(true);
      expect(result).toHaveLength(2);
      expect(mockToolingQuery.calledWith(queryOne)).toBe(true);
      expect(mockToolingQuery.calledWith(`${queryStart}('7092M000000Vt94QAC-0')`));
    });

    it('should split the queue into chunks of 500 records', async () => {
      const queryStart =
        'SELECT Id, QueueItemId, StackTrace, Message, RunTime, TestTimestamp, AsyncApexJobId, MethodName, Outcome, ApexLogId, IsTestSetup, ApexClass.Id, ApexClass.Name, ApexClass.NamespacePrefix FROM ApexTestResult WHERE QueueItemId IN ';
      const queryStartSeparatorCount = queryStart.split(',').length - 1;

      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: []
      });

      const queueItemRecord: ApexTestQueueItemRecord[] = [];

      let count = 0;
      while (count < 1800) {
        const record: ApexTestQueueItemRecord = {
          Id: `7092M000000Vt94QAC-${count}`,
          Status: 'Completed',
          ApexClassId: '01p2M00000O6tXZQAZ',
          TestRunResultId: '05m2M000000TgYuQAK'
        };
        queueItemRecord.push(record);
        count++;
      }

      const testQueueItems: ApexTestQueueItem = {
        done: true,
        totalSize: 1800,
        records: queueItemRecord
      };

      const asyncTestSrv = new AsyncTests(mockConnection);
      await asyncTestSrv.getAsyncTestResults(testQueueItems);

      expect(mockToolingQuery.args).toHaveLength(4);

      const callOneIdCount = mockToolingQuery.getCall(0).args[0].split(',').length - queryStartSeparatorCount;
      expect(callOneIdCount).toBe(QUERY_RECORD_LIMIT);

      const callTwoIdCount = mockToolingQuery.getCall(1).args[0].split(',').length - queryStartSeparatorCount;
      expect(callTwoIdCount).toBe(QUERY_RECORD_LIMIT);

      const callThreeIdCount = mockToolingQuery.getCall(2).args[0].split(',').length - queryStartSeparatorCount;
      expect(callThreeIdCount).toBe(QUERY_RECORD_LIMIT);

      const callFourIdCount = mockToolingQuery.getCall(3).args[0].split(',').length - queryStartSeparatorCount;
      expect(callFourIdCount).toBe(300);

      expect(callOneIdCount + callTwoIdCount + callThreeIdCount + callFourIdCount).toBe(1800);
    });

    it('should format single query correctly', async () => {
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
      const id = '7092M000000Vt94QAC';
      mockToolingQuery.resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '07Mxx00000F2Xx6UAF',
            QueueItemId: id,
            StackTrace: null,
            Message: null,
            AsyncApexJobId: testRunId,
            MethodName: 'testLoggerLog',
            Outcome: 'Pass',
            ApexLogId: null,
            ApexClass: {
              Id: '01pxx00000O6tXZQAZ',
              Name: 'TestLogger',
              NamespacePrefix: 't3st',
              FullName: 't3st__TestLogger'
            },
            RunTime: 8,
            TestTimestamp: '3'
          }
        ]
      } as unknown as ApexTestResult);
      const singleQuery = `${queryStart}('${id}')`;

      const asyncTestSrv = new AsyncTests(mockConnection);
      const result = await asyncTestSrv.getAsyncTestResults(pollResponse);

      expect(mockToolingQuery.calledOnce).toBe(true);
      expect(mockToolingQuery.calledWith(singleQuery)).toBe(true);
      expect(result).toHaveLength(1);
    });
  });

  describe('Abort Test Runs', () => {
    it('should send requests to abort test run', async () => {
      const pending = { Id: '7095w000000JR5mAAG', Status: 'Processing' };
      const complete = { Id: '7095w000000JR5nAAG', Status: 'Completed' };
      $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 2,
        records: [pending, complete]
      });
      const toolingUpdateStub = $$.SANDBOX.stub(mockConnection.tooling, 'update').resolves([
        { success: true, id: pending.Id, errors: [] }
      ]);

      const asyncTestSrv = new AsyncTests(mockConnection);
      await asyncTestSrv.abortTestRun(testRunId);

      sinon.assert.calledOnceWithExactly(
        toolingUpdateStub,
        'ApexTestQueueItem',
        [{ Id: pending.Id, Status: 'Aborted' }],
        {
          allOrNone: false,
          allowRecursive: true
        }
      );
      expect(pending.Status).toBe('Processing');
    });

    it('finishes aborting when the queue lookup takes longer than the polling timeout', async ({ onTestFinished }) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const requestOptions: AsyncTestConfiguration = {
        classNames: 'TestSample',
        testLevel: 'RunSpecifiedTests'
      };
      const testAsyncRequest = {
        method: 'POST',
        url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
        body: JSON.stringify(requestOptions),
        headers: {
          'content-type': 'application/json'
        }
      };
      toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

      // Mock the tooling query responses for polling
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');

      // First call - initial test run status
      mockToolingQuery.onFirstCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            AsyncApexJobId: testRunId,
            Status: 'Queued',
            ClassesEnqueued: 1,
            StartTime: testStartTime,
            TestTime: null,
            UserId: '005xx000000abcDAAU'
          }
        ]
      });

      // Second call - test queue items
      mockToolingQuery.onSecondCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '7092M000000Vt94QAC',
            Status: 'Processing',
            ApexClassId: '01p2M00000O6tXZQAZ',
            TestRunResultId: '05m2M000000TgYuQAK'
          }
        ]
      });

      const abortQueue = {
        done: true,
        totalSize: 1,
        records: [{ Id: '7092M000000Vt94QAC', Status: 'Processing' }]
      };
      const { promise, resolve } = Promise.withResolvers<typeof abortQueue>();
      mockToolingQuery.onThirdCall().returns(promise as unknown as ReturnType<Connection['tooling']['query']>);

      // Tooling can omit the summary when a just-submitted run is aborted.
      mockToolingQuery.onCall(3).resolves({ done: true, totalSize: 0, records: [] });

      const update = $$.SANDBOX.stub(mockConnection.tooling, 'update').resolves([
        { success: true, id: '7092M000000Vt94QAC', errors: [] }
      ]);
      const cancellationTokenSource = new CancellationTokenSource();
      const testSrv = new TestService(mockConnection);
      const report = $$.SANDBOX.spy((event: Parameters<ApexTestProgressReporter['report']>[0]) =>
        event.value === 'pollingProcessingTestRun' ? cancellationTokenSource.asyncCancel() : undefined
      );
      const result = testSrv.runTestAsynchronous(
        requestOptions,
        false,
        undefined,
        { report },
        cancellationTokenSource.token,
        Duration.milliseconds(100),
        Duration.milliseconds(1)
      );
      const resultCheck = expect(result).resolves.toMatchObject({
        summary: { testRunId, testsRan: 0, userId: '' },
        tests: []
      });

      await vi.advanceTimersByTimeAsync(10);
      sinon.assert.calledThrice(mockToolingQuery);
      sinon.assert.notCalled(update);
      await vi.advanceTimersByTimeAsync(100);
      resolve(abortQueue);
      await resultCheck;

      sinon.assert.calledOnceWithMatch(update, 'ApexTestQueueItem', [{ Id: '7092M000000Vt94QAC', Status: 'Aborted' }]);
      sinon.assert.calledWithMatch(report, { value: 'abortingTestRun', testRunId });
      sinon.assert.calledWithMatch(report, { value: 'abortingTestRunRequested', testRunId });
    });

    it('rejects with a plain Error when cancellation was already requested after submission', async () => {
      toolingRequestStub.resolves(testRunId);
      const cancellation = new CancellationTokenSource();
      await cancellation.asyncCancel();

      await expect(
        new AsyncTests(mockConnection).runTests(
          { testLevel: 'RunLocalTests' },
          false,
          false,
          undefined,
          cancellation.token
        )
      ).rejects.toMatchObject({ name: 'Error', message: nls.localize('testRunCancelled') });
    });
  });

  describe('Format Test Errors', () => {
    it('should format test error when running asynchronous tests', async () => {
      const requestOptions: AsyncTestConfiguration = {
        classNames: 'TestSample',
        testLevel: 'RunSpecifiedTests'
      };
      const testAsyncRequest = {
        method: 'POST',
        url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
        body: JSON.stringify(requestOptions),
        headers: {
          'content-type': 'application/json'
        }
      };
      toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

      // Mock the tooling query responses
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
      mockToolingQuery.onFirstCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            AsyncApexJobId: testRunId,
            Status: 'Queued',
            ClassesEnqueued: 1,
            StartTime: testStartTime,
            TestTime: null,
            UserId: '005xx000000abcDAAU'
          }
        ]
      });
      const errMsg = "sObject type 'ApexClass' is not supported.";
      mockToolingQuery.onSecondCall().rejects(new Error(errMsg));

      const testSrv = new TestService(mockConnection);
      await expect(
        testSrv.runTestAsynchronous(requestOptions, false, false, undefined, undefined, Duration.minutes(2))
      ).rejects.toThrow(nls.localize('invalidsObjectErr', ['ApexClass', errMsg]));
      expect(formatTestErrorsMock).toHaveBeenCalledOnce();
      sinon.assert.calledTwice(mockToolingQuery);
    });
  });

  describe('Report Test Run Status', () => {
    it('should poll the run status until complete', async () => {
      const asyncTestSrv = new AsyncTests(mockConnection);
      const mockToolingQueryProgress = $$.SANDBOX.stub(mockConnection.tooling, 'query');
      mockToolingQueryProgress
        .onFirstCall()
        .resolves({
          done: true,
          totalSize: 1,
          records: [
            {
              AsyncApexJobId: testRunId,
              Status: 'Queued',
              ClassesEnqueued: 1,
              StartTime: testStartTime,
              TestTime: null,
              UserId: '005xx000000abcDAAU'
            }
          ]
        })
        .onSecondCall()
        .resolves({
          done: true,
          totalSize: 1,
          records: [
            {
              AsyncApexJobId: testRunId,
              Status: 'Completed',
              StartTime: testStartTime,
              TestTime: null,
              UserId: '005xx000000abcDAAU'
            }
          ]
        })
        .onThirdCall()
        .resolves(flowQueue)
        .onCall(3)
        .resolves(flowQueryResult);

      await expect(asyncTestSrv.reportAsyncResults(testRunId)).resolves.toMatchObject({
        summary: { testRunId, outcome: 'Passed', testsRan: 1 },
        tests: [{ category: 'Flow' }]
      });
      sinon.assert.callCount(mockToolingQueryProgress, 4);
    });

    it('stops reporting on cancellation without aborting the existing run', async () => {
      const cancellation = new CancellationTokenSource();
      await cancellation.asyncCancel();
      const query = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        ...completedSummary,
        records: [{ ...completedSummary.records[0], Status: 'Queued' }]
      });
      const update = $$.SANDBOX.stub(mockConnection.tooling, 'update');

      await expect(
        new AsyncTests(mockConnection).reportAsyncResults(testRunId, false, cancellation.token)
      ).rejects.toMatchObject({ name: 'Error', message: nls.localize('testRunCancelled') });

      sinon.assert.calledOnce(query);
      sinon.assert.notCalled(update);
    });
  });

  describe('Supports Test Setup Feature', () => {
    it("should verify org's api version supports test setup feature", async () => {
      const asyncTests = new AsyncTests(mockConnection);
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');

      const fieldExists = await asyncTests.supportsTestSetupFeature();
      expect(fieldExists).toBe(true);
      expect(retrieveMaxApiVersionStub.calledOnce).toBe(true);

      const mockQueryResult = {
        done: true,
        totalSize: 1,
        records: [
          {
            Status: 'Completed',
            ClassesCompleted: 5,
            ClassesEnqueued: 5,
            MethodsEnqueued: 5,
            StartTime: '2021-01-01T00:00:00Z',
            EndTime: '2021-01-01T00:10:00Z',
            TestTime: 600_000,
            UserId: '005xx000000abcDAAU'
          }
        ]
      };

      mockToolingQuery.resolves(mockQueryResult);

      const runStatusResult = await asyncTests.checkRunStatus(testRunId);

      expect(runStatusResult.testsComplete).toBe(true);
      expect(runStatusResult.testRunSummary).toEqual(mockQueryResult.records[0]);
      expect(mockToolingQuery.calledOnce).toBe(true);

      const expectedQueryWithTestSetupTime = `SELECT AsyncApexJobId, Status, ClassesCompleted, ClassesEnqueued, MethodsEnqueued, StartTime, EndTime, TestTime, TestSetupTime, UserId FROM ApexTestRunResult WHERE AsyncApexJobId = '${testRunId}'`;
      expect(mockToolingQuery.getCall(0).args[0]).toBe(expectedQueryWithTestSetupTime);
    });
    it('should handle absence of TestSetupTime field and modify query accordingly', async () => {
      retrieveMaxApiVersionStub.resolves('60.0');
      const asyncTests = new AsyncTests(mockConnection);
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');

      const fieldExists = await asyncTests.supportsTestSetupFeature();

      expect(fieldExists).toBe(false);
      expect(retrieveMaxApiVersionStub.calledOnce).toBe(true);

      const mockQueryResult = {
        done: true,
        totalSize: 1,
        records: [
          {
            Status: 'Completed',
            ClassesCompleted: 5,
            ClassesEnqueued: 5,
            MethodsEnqueued: 5,
            StartTime: '2021-01-01T00:00:00Z',
            EndTime: '2021-01-01T00:10:00Z',
            TestTime: 600_000,
            UserId: '005xx000000abcDAAU'
          }
        ]
      };

      mockToolingQuery.resolves(mockQueryResult);

      const runStatusResult = await asyncTests.checkRunStatus(testRunId);

      expect(runStatusResult.testsComplete).toBe(true);
      expect(runStatusResult.testRunSummary).toEqual(mockQueryResult.records[0]);
      expect(mockToolingQuery.calledOnce).toBe(true);

      const expectedQueryWithoutTestSetupTime = `SELECT AsyncApexJobId, Status, ClassesCompleted, ClassesEnqueued, MethodsEnqueued, StartTime, EndTime, TestTime, UserId FROM ApexTestRunResult WHERE AsyncApexJobId = '${testRunId}'`;
      expect(mockToolingQuery.getCall(0).args[0]).toBe(expectedQueryWithoutTestSetupTime);
    });
  });

  describe('Polling timeout', () => {
    it('should return test run ID when polling times out', async () => {
      const requestOptions: AsyncTestConfiguration = {
        classNames: 'TestSample',
        testLevel: 'RunSpecifiedTests'
      };
      const testAsyncRequest = {
        method: 'POST',
        url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
        body: JSON.stringify(requestOptions),
        headers: {
          'content-type': 'application/json'
        }
      };
      toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

      // Mock the tooling query to return a status that will keep polling
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
      mockToolingQuery.onFirstCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            AsyncApexJobId: testRunId,
            Status: 'Queued',
            ClassesEnqueued: 1,
            StartTime: testStartTime,
            TestTime: null,
            UserId: '005xx000000abcDAAU'
          }
        ]
      });
      mockToolingQuery.onSecondCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '7092M000000Vt94QAC',
            Status: 'Processing',
            ApexClassId: '01p2M00000O6tXZQAZ',
            TestRunResultId: '05m2M000000TgYuQAK'
          }
        ]
      });

      // Mock the logger to capture the info message
      const loggerStub = $$.SANDBOX.stub(Logger.prototype, 'info');
      const debugStub = $$.SANDBOX.stub(Logger.prototype, 'debug');

      const testSrv = new TestService(mockConnection);
      const result = await testSrv.runTestAsynchronous(
        requestOptions,
        false,
        false,
        undefined,
        undefined,
        Duration.milliseconds(10) // Very short timeout to trigger timeout quickly
      );

      // Verify that the result contains the test run ID
      expect(result).toHaveProperty('testRunId');
      expect((result as TestRunIdResult).testRunId).toBe(testRunId);

      // Verify that the debug message was logged
      expect(debugStub.args.some(([message]) => String(message).includes(testRunId))).toBe(true);

      // Verify that the info message with the command was logged
      const username = mockConnection.getUsername();
      sinon.assert.calledWith(loggerStub, nls.localize('runTestReportCommand', [testRunId, username ?? '']));
    });

    it('should return test run ID after a polling timeout', async () => {
      const requestOptions: AsyncTestConfiguration = {
        classNames: 'TestSample',
        testLevel: 'RunSpecifiedTests'
      };
      const testAsyncRequest = {
        method: 'POST',
        url: `${mockConnection.tooling._baseUrl()}/runTestsAsynchronous`,
        body: JSON.stringify(requestOptions),
        headers: {
          'content-type': 'application/json'
        }
      };
      toolingRequestStub.withArgs(testAsyncRequest).returns(testRunId);

      // Mock the tooling query to return a status that will keep polling
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query');
      mockToolingQuery.onFirstCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            AsyncApexJobId: testRunId,
            Status: 'Queued',
            ClassesEnqueued: 1,
            StartTime: testStartTime,
            TestTime: null,
            UserId: '005xx000000abcDAAU'
          }
        ]
      });
      mockToolingQuery.onSecondCall().resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '7092M000000Vt94QAC',
            Status: 'Processing',
            ApexClassId: '01p2M00000O6tXZQAZ',
            TestRunResultId: '05m2M000000TgYuQAK'
          }
        ]
      });

      // Mock the logger to capture the info message
      const loggerStub = $$.SANDBOX.stub(Logger.prototype, 'info');
      const debugStub = $$.SANDBOX.stub(Logger.prototype, 'debug');

      const testSrv = new TestService(mockConnection);

      // A polling timeout returns the test run ID instead of throwing.
      const result = await testSrv.runTestAsynchronous(
        requestOptions,
        false,
        false,
        undefined,
        undefined,
        Duration.milliseconds(10) // Very short timeout to trigger timeout quickly
      );

      // Verify that the result is a TestRunIdResult
      expect(result).toHaveProperty('testRunId');
      expect((result as TestRunIdResult).testRunId).toBe(testRunId);

      // Verify that the appropriate messages were logged
      expect(debugStub.args.some(([message]) => String(message).includes(testRunId))).toBe(true);

      const username = mockConnection.getUsername();
      sinon.assert.calledWith(loggerStub, nls.localize('runTestReportCommand', [testRunId, username ?? '']));
    });
  });

  describe('run Apex and Flow tests in the same test run', () => {
    let asyncTests: AsyncTests;

    beforeEach(() => {
      asyncTests = new AsyncTests(mockConnection);
    });
    it('should query the correct test results objects depending on the category', async () => {
      const testQueueResult = {
        done: true,
        totalSize: 3,
        records: [
          {
            Id: '709000000000001',
            ApexClassId: '01p000000000001',
            Status: 'Completed',
            TestRunResultId: 'result1'
          } as ApexTestQueueItemRecord,
          {
            Id: '709000000000002',
            ApexClassId: null,
            Status: 'Completed',
            TestRunResultId: 'result2'
          } as ApexTestQueueItemRecord,
          {
            Id: '709000000000003',
            ApexClassId: '01p000000000002',
            Status: 'Completed',
            TestRunResultId: 'result3'
          } as ApexTestQueueItemRecord
        ]
      };

      // Mock responses for Apex tests
      const mockApexResults = {
        done: true,
        totalSize: 2,
        records: [
          {
            Id: '07M000000000001',
            QueueItemId: '709000000000001',
            StackTrace: null as string | null,
            Message: null as string | null,
            RunTime: 100,
            TestTimestamp: '2023-01-01T10:00:00.000Z',
            AsyncApexJobId: '707000000000001',
            MethodName: 'testMethod1',
            Outcome: 'Pass',
            ApexLogId: null as string | null,
            ApexClass: {
              Id: '01p000000000001',
              Name: 'TestClass1',
              NamespacePrefix: null as string | null
            }
          },
          {
            Id: '07M000000000002',
            QueueItemId: '709000000000003',
            StackTrace: null as string | null,
            Message: null as string | null,
            RunTime: 150,
            TestTimestamp: '2023-01-01T10:00:00.000Z',
            AsyncApexJobId: '707000000000001',
            MethodName: 'testMethod2',
            Outcome: 'Pass',
            ApexLogId: null as string | null,
            ApexClass: {
              Id: '01p000000000002',
              Name: 'TestClass2',
              NamespacePrefix: null as string | null
            }
          }
        ]
      };

      // Mock responses for Flow tests
      const mockFlowResults = {
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '2hU000000000001',
            ApexTestQueueItemId: '709000000000002',
            Result: 'Pass',
            TestStartDateTime: '2023-01-01T10:00:00.000Z',
            TestEndDateTime: '2023-01-01T10:00:05.000Z',
            FlowTest: { DeveloperName: 'TestFlow' },
            FlowDefinition: {
              DeveloperName: 'MyFlow',
              NamespacePrefix: null as string | null
            }
          }
        ]
      };

      // Setup mock to return different results based on query type
      const queryResult = (query: string): ReturnType<typeof mockConnection.tooling.query> => {
        if (/FROM ApexTestResult\b/.test(query)) {
          return mockApexResults as unknown as ReturnType<typeof mockConnection.tooling.query>;
        }
        if (/FROM FlowTestResult\b/.test(query)) {
          return mockFlowResults as unknown as ReturnType<typeof mockConnection.tooling.query>;
        }
        throw new Error(`Unexpected tooling query: ${query}`);
      };
      const mockToolingQuery = $$.SANDBOX.stub(mockConnection.tooling, 'query').callsFake(queryResult);

      // Execute the test
      const results = await asyncTests.getAsyncTestResults(testQueueResult);

      // Verify that both queries were executed
      expect(mockToolingQuery.calledTwice).toBe(true);

      // Verify ApexTestResult query was called correctly
      const apexQuery = mockToolingQuery.getCalls().find(call => call.args[0].includes('ApexTestResult'));
      expect(apexQuery).toBeDefined();
      expect(apexQuery!.args[0]).toContain('FROM ApexTestResult');
      expect(apexQuery!.args[0]).toContain('WHERE QueueItemId IN');
      expect(apexQuery!.args[0]).toContain("'709000000000001'");
      expect(apexQuery!.args[0]).toContain("'709000000000003'");
      expect(apexQuery!.args[0]).not.toContain("'709000000000002'"); // Flow test should not be in Apex query

      // Verify FlowTestResult query was called correctly
      const flowQuery = mockToolingQuery.getCalls().find(call => call.args[0].includes('FlowTestResult'));
      expect(flowQuery).toBeDefined();
      expect(flowQuery!.args[0]).toContain('FROM FlowTestResult');
      expect(flowQuery!.args[0]).toContain('WHERE ApexTestQueueItemId IN');
      expect(flowQuery!.args[0]).toContain("'709000000000002'");
      expect(flowQuery!.args[0]).not.toContain("'709000000000001'"); // Apex tests should not be in Flow query
      expect(flowQuery!.args[0]).not.toContain("'709000000000003'"); // Apex tests should not be in Flow query

      // Verify results structure and categories
      expect(results).toHaveLength(2);

      const apexResult = results.find((r: any) => r.category === 'Apex');
      expect(apexResult).toBeDefined();
      expect(apexResult!.records).toHaveLength(2);

      const flowResult = results.find((r: any) => r.category === 'Flow');
      expect(flowResult).toBeDefined();
      expect(flowResult!.records).toHaveLength(1);
    });
  });
});

describe('Create Result Files', () => {
  const writtenFiles: Array<{ path: string; content: string }> = [];
  const fileOutput: typeof FileOutput.Service = {
    createDirectory: () => Effect.void,
    writeFile: (directory, fileName, content) =>
      Stream.runCollect(content).pipe(
        Effect.map(chunks => chunks.join('')),
        Effect.map(content => {
          const path = join(directory, fileName);
          writtenFiles.push({ path, content });
          return path;
        })
      )
  };
  const writeFiles = (result: Parameters<typeof writeResultFiles>[0], config: OutputDirConfig, codeCoverage = false) =>
    Effect.runPromise(
      writeResultFiles(result, config, { codeCoverage }).pipe(Effect.provideService(FileOutput, fileOutput))
    );

  beforeEach(() => {
    writtenFiles.length = 0;
  });

  it('should create test-run-id.txt if no result format nor fileInfos are specified', async () => {
    const config = {
      dirPath: 'path/to/directory'
    } as OutputDirConfig;
    await writeFiles(testResultData, config);

    expect(writtenFiles).toEqual([{ path: join(config.dirPath, 'test-run-id.txt'), content: testRunId }]);
  });

  it('should still create test-run-id.txt if result format is specified with AsyncApexJobId result', async () => {
    const config: OutputDirConfig = {
      dirPath: 'path/to/directory',
      resultFormats: ['tap']
    };

    await writeFiles({ testRunId } as TestRunIdResult, config);

    expect(writtenFiles).toEqual([{ path: join(config.dirPath, 'test-run-id.txt'), content: testRunId }]);
  });

  it('should still create test-run-id.txt if code coverage is specified with AsyncApexJobId result', async () => {
    const config = {
      dirPath: 'path/to/directory'
    };

    await writeFiles({ testRunId } as TestRunIdResult, config, true);

    expect(writtenFiles).toEqual([{ path: join(config.dirPath, 'test-run-id.txt'), content: testRunId }]);
  });

  it('should create the json files if json result format is specified', async () => {
    const config = {
      dirPath: 'path/to/directory',
      resultFormats: ['json']
    } as OutputDirConfig;
    await writeFiles(testResultData, config);

    expect(writtenFiles.map(file => file.path)).toEqual([
      join(config.dirPath, 'test-run-id.txt'),
      join(config.dirPath, `test-result-${testRunId}.json`)
    ]);
  });

  it('should create the junit result files if junit result format is specified', async () => {
    const config = {
      dirPath: 'path/to/directory',
      resultFormats: ['junit']
    } as OutputDirConfig;
    await writeFiles(testResultData, config);

    expect(writtenFiles.map(file => file.path)).toEqual([
      join(config.dirPath, 'test-run-id.txt'),
      join(config.dirPath, `test-result-${testRunId}-junit.xml`)
    ]);
  });

  it('should create the tap result files if result format is specified', async () => {
    const config = {
      dirPath: 'path/to/directory',
      resultFormats: ['tap']
    } as OutputDirConfig;
    await writeFiles(testResultData, config);

    expect(writtenFiles.map(file => file.path)).toEqual([
      join(config.dirPath, 'test-run-id.txt'),
      join(config.dirPath, `test-result-${testRunId}-tap.txt`)
    ]);
  });

  it('should throw an error if unexpected type is specified for result format', async () => {
    const config = {
      dirPath: 'path/to/directory',
      resultFormats: ['rando']
    };
    try {
      // @ts-ignore
      await writeFiles(testResultData, config, true);
      fail();
    } catch (e) {
      expect(e.message).toBe('Specified result formats must be one of json, junit, tap, human, markdown, or text');
    }
  });

  it('should create code coverage files if set to true', async () => {
    const config = {
      dirPath: 'path/to/directory'
    } as OutputDirConfig;
    await writeFiles(testResultData, config, true);

    expect(writtenFiles.map(file => file.path)).toEqual([
      join(config.dirPath, 'test-run-id.txt'),
      join(config.dirPath, `test-result-${testRunId}-codecoverage.json`)
    ]);
  });

  it('should create any files provided in fileInfos', async () => {
    const config = {
      dirPath: 'path/to/directory',
      fileInfos: [{ filename: 'test-result-myFile.json', content: { summary: {} } }]
    } as OutputDirConfig;
    await writeFiles(testResultData, config);

    expect(writtenFiles.map(file => file.path)).toEqual([
      join(config.dirPath, 'test-run-id.txt'),
      join(config.dirPath, 'test-result-myFile.json')
    ]);
  });
});
