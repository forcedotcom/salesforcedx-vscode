/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import type { AsyncApexJobId } from '@salesforce/effect-schemas/ids';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Iterable from 'effect/Iterable';
import { isNotNull, isNull, isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { QUERY_RECORD_LIMIT } from '../tests/constants.js';
import { formatStartTime } from '../utils/dateUtil.js';
import { addCodeCoverage } from './codeCoverage.js';
import { getDiagnostic } from './diagnostics.js';
import { causeMessage } from './errors.js';
import { addFlowCoverage } from './flowCoverage.js';
import { normalizeFlowTestRow, queryFlowTestRows } from './flowTestResults.js';
import { queryRecords } from './records.js';
import { ApexOperationError } from './schema/errors.js';
import { ApexTestQueueItemRecordSchema, AsyncTestRunSummarySchema } from './schema/wire/asyncTests.js';
import { calculatePercentage, transformTestResult } from './testResults.js';
import { ApexTestResultQueryRecordSchema, TestResultRawSchema, TestResultSchema } from './testTypes.js';

const operation = 'readAsyncTestResults';
const readMethodResults = Effect.fn('Apex.readMethodResults')(function* (
  connection: Connection,
  records: readonly (typeof ApexTestQueueItemRecordSchema.Type)[],
  supportsSetup: boolean
) {
  const apexRecords = yield* Effect.forEach(
    Iterable.chunksOf(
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
  const flowRows = yield* queryFlowTestRows(
    connection,
    records.filter(record => isNull(record.ApexClassId)).map(record => record.Id),
    operation
  ).pipe(Effect.map(chunks => chunks.flat()));
  const tests = [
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
    ...flowRows.map(normalizeFlowTestRow)
  ];
  return { tests, flowRows };
});

/** Reads a live snapshot in the caller's fiber; startTime belongs to the submitted run. */
export const readAsyncTestResults = Effect.fn('Apex.readAsyncTestResults')(function* (
  connection: Connection,
  testRunId: AsyncApexJobId,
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
    Effect.map(([firstSummary]) => firstSummary),
    Effect.filterOrFail(
      isNotUndefined,
      () => new ApexOperationError({ operation, message: `No test run summary found for ${testRunId}` })
    )
  );
  const { tests, flowRows } = yield* queryRecords({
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
  return yield* (
    codeCoverage
      ? addCodeCoverage(connection, result).pipe(
          Effect.flatMap(withApexCoverage => addFlowCoverage(connection, withApexCoverage, { rows: flowRows }))
        )
      : Effect.succeed(result)
  ).pipe(Effect.map(transformTestResult), Effect.flatMap(Schema.decodeUnknownEffect(TestResultSchema)));
});
