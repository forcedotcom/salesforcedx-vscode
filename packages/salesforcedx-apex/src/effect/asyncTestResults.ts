/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TestRunId } from './schema/salesforceId.js';
import type { Connection } from '@salesforce/core';
import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { isNotNull, isNull, isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { QUERY_RECORD_LIMIT } from '../tests/constants.js';
import { formatStartTime } from '../utils/dateUtil.js';
import { getAggregateCodeCoverage, getOrgWideCoverage, getPerClassCodeCoverage } from './codeCoverage.js';
import { getDiagnostic } from './diagnostics.js';
import { causeMessage } from './errors.js';
import { queryRecords } from './records.js';
import { ApexOperationError } from './schema/errors.js';
import { ApexTestQueueItemRecordSchema, AsyncTestRunSummarySchema } from './schema/wire/asyncTests.js';
import { calculatePercentage, transformTestResult } from './testResults.js';
import {
  ApexTestResultQueryRecordSchema,
  FlowTestResultRecordSchema,
  TestResultRawSchema,
  TestResultSchema
} from './testTypes.js';

const operation = 'readAsyncTestResults';
const readMethodResults = Effect.fn('Apex.readMethodResults')(function* (
  connection: Connection,
  records: readonly (typeof ApexTestQueueItemRecordSchema.Type)[],
  supportsSetup: boolean
) {
  const apexRecords = yield* Effect.forEach(
    Arr.chunksOf(
      records.filter(record => isNotNull(record.ApexClassId)),
      QUERY_RECORD_LIMIT
    ),
    chunk =>
      queryRecords({
        connection,
        operation,
        soql: `SELECT Id, QueueItemId, StackTrace, Message, RunTime, TestTimestamp, AsyncApexJobId, MethodName, Outcome, ApexLogId, ${supportsSetup ? 'IsTestSetup, ' : ''}ApexClass.Id, ApexClass.Name, ApexClass.NamespacePrefix FROM ApexTestResult WHERE QueueItemId IN (${chunk.map(record => `'${record.Id}'`).join(',')})`,
        record: ApexTestResultQueryRecordSchema,
        tooling: true
      }),
    { concurrency: 'unbounded' }
  ).pipe(Effect.map(chunks => chunks.flat()));
  const flowRecords = yield* Effect.forEach(
    Arr.chunksOf(
      records.filter(record => isNull(record.ApexClassId)),
      QUERY_RECORD_LIMIT
    ),
    chunk =>
      queryRecords({
        connection,
        operation,
        soql: `SELECT Id, ApexTestQueueItemId, Result, TestStartDateTime, TestEndDateTime, FlowTest.DeveloperName, FlowDefinition.DeveloperName, FlowDefinition.NamespacePrefix FROM FlowTestResult WHERE ApexTestQueueItemId IN (${chunk.map(record => `'${record.Id}'`).join(',')})`,
        record: FlowTestResultRecordSchema,
        tooling: true
      }),
    { concurrency: 'unbounded' }
  ).pipe(Effect.map(chunks => chunks.flat()));
  return [
    ...apexRecords.map(record => {
      const fullClassName = [record.ApexClass.NamespacePrefix, record.ApexClass.Name].filter(Boolean).join('.');
      return {
        id: record.Id,
        queueItemId: record.QueueItemId,
        ...(record.StackTrace ? { stackTrace: record.StackTrace } : {}),
        ...(record.Message ? { message: record.Message } : {}),
        asyncApexJobId: record.AsyncApexJobId,
        methodName: record.MethodName ?? undefined,
        outcome: record.Outcome,
        apexLogId: record.ApexLogId,
        isTestSetup: record.IsTestSetup,
        apexClass: {
          id: record.ApexClass.Id,
          name: record.ApexClass.Name,
          ...(record.ApexClass.NamespacePrefix ? { namespacePrefix: record.ApexClass.NamespacePrefix } : {}),
          fullName: fullClassName
        },
        runTime: record.RunTime ?? 0,
        testTimestamp: record.TestTimestamp,
        fullName: record.MethodName ? `${fullClassName}.${record.MethodName}` : fullClassName,
        ...(record.Message || record.StackTrace
          ? { diagnostic: getDiagnostic({ message: record.Message, stackTrace: record.StackTrace }) }
          : {}),
        category: 'Apex' as const
      };
    }),
    ...flowRecords.map(record => {
      const fullClassName = [record.FlowDefinition.NamespacePrefix, record.FlowDefinition.DeveloperName]
        .filter(Boolean)
        .join('.');
      return {
        id: record.Id,
        queueItemId: record.ApexTestQueueItemId,
        methodName: record.FlowTest.DeveloperName,
        outcome: record.Result === 'Error' ? 'Fail' : record.Result,
        apexClass: {
          name: record.FlowDefinition.DeveloperName,
          ...(record.FlowDefinition.NamespacePrefix ? { namespacePrefix: record.FlowDefinition.NamespacePrefix } : {}),
          fullName: fullClassName
        },
        runTime: 0,
        testTimestamp: record.TestStartDateTime,
        fullName: `${fullClassName}.${record.FlowTest.DeveloperName}`,
        category: 'Flow' as const
      };
    })
  ];
});

/** Reads a live snapshot in the caller's fiber; startTime belongs to the submitted run. */
export const readAsyncTestResults = Effect.fn('Apex.readAsyncTestResults')(function* (
  connection: Connection,
  testRunId: TestRunId,
  startTime: number,
  codeCoverage = false
) {
  const supportsSetup = yield* Effect.tryPromise({
    try: () => connection.retrieveMaxApiVersion(),
    catch: cause => new ApexOperationError({ operation, message: causeMessage(cause) })
  }).pipe(Effect.map(version => parseFloat(version) >= 61));
  const summary = yield* queryRecords({
    connection,
    operation,
    soql: `SELECT Status, StartTime, TestTime, ${supportsSetup ? 'TestSetupTime, ' : ''}UserId FROM ApexTestRunResult WHERE AsyncApexJobId = '${testRunId}'`,
    record: AsyncTestRunSummarySchema,
    tooling: true
  }).pipe(
    Effect.map(([summary]) => summary),
    Effect.filterOrFail(
      isNotUndefined,
      () => new ApexOperationError({ operation, message: `No test run summary found for ${testRunId}` })
    )
  );
  const tests = yield* queryRecords({
    connection,
    operation,
    soql: `SELECT Id, Status, ApexClassId, TestRunResultId FROM ApexTestQueueItem WHERE ParentJobId = '${testRunId}'`,
    record: ApexTestQueueItemRecordSchema,
    tooling: true
  }).pipe(Effect.flatMap(records => readMethodResults(connection, records, supportsSetup)));
  const passing = tests.filter(test => test.outcome === 'Pass').length;
  const failing = tests.filter(test => test.outcome === 'Fail' || test.outcome === 'CompileFail').length;
  const skipped = tests.filter(test => test.outcome === 'Skip').length;
  const result = yield* Schema.decodeUnknownEffect(TestResultRawSchema)({
    summary: {
      outcome:
        failing > 0 ? 'Failed' : passing === 0 ? 'Skipped' : summary.Status === 'Completed' ? 'Passed' : summary.Status,
      testsRan: tests.length,
      passing,
      failing,
      skipped,
      passRate: calculatePercentage(passing, tests.length),
      failRate: calculatePercentage(failing, tests.length),
      skipRate: calculatePercentage(skipped, tests.length),
      testStartTime: formatStartTime(summary.StartTime, 'ISO'),
      testSetupTimeInMs: summary.TestSetupTime,
      testExecutionTimeInMs: summary.TestTime ?? 0,
      testTotalTimeInMs: summary.TestTime ?? 0,
      commandTimeInMs: (yield* Clock.currentTimeMillis) - startTime,
      hostname: connection.instanceUrl,
      orgId: connection.getAuthInfoFields().orgId,
      username: connection.getUsername(),
      testRunId,
      userId: summary.UserId
    },
    tests
  });
  if (codeCoverage) {
    const perClass = yield* getPerClassCodeCoverage(
      connection,
      new Set(result.tests.flatMap(test => (test.apexClass.id ? [test.apexClass.id] : [])))
    );
    const coveredIds = new Set<string>();
    const tests = result.tests.map(test => {
      if (test.methodName === undefined) return test;
      const coverage = perClass.get(`${test.apexClass.id}-${test.methodName}`);
      if (coverage) {
        coverage.forEach(item => coveredIds.add(item.apexClassOrTriggerId));
      }
      return coverage ? { ...test, perClassCoverage: coverage } : test;
    });
    const aggregate = yield* getAggregateCodeCoverage(connection, coveredIds);
    return yield* Schema.decodeUnknownEffect(TestResultSchema)(
      transformTestResult({
        ...result,
        tests,
        codecoverage: aggregate.codeCoverageResults,
        summary: {
          ...result.summary,
          totalLines: aggregate.totalLines,
          coveredLines: aggregate.coveredLines,
          testRunCoverage: calculatePercentage(aggregate.coveredLines, aggregate.totalLines),
          orgWideCoverage: yield* getOrgWideCoverage(connection)
        }
      })
    );
  }
  return yield* Schema.decodeUnknownEffect(TestResultSchema)(transformTestResult(result));
});
