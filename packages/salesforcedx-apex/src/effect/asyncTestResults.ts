/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ApexTestQueueItemRecord, ApexTestResultDataRaw, TestResultRaw } from '../tests/apiTypes.js';
import type { Connection } from '@salesforce/core';
import { UserId, type AsyncApexJobId } from '@salesforce/effect-schemas/ids';
import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Filter from 'effect/Filter';
import * as Iterable from 'effect/Iterable';
import * as Match from 'effect/Match';
import { isNotNull, isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { QUERY_RECORD_LIMIT } from '../tests/constants.js';
import { formatStartTime } from '../utils/dateUtil.js';
import { queryTestQueue } from './asyncTests.js';
import { addCodeCoverage } from './codeCoverage.js';
import { getDiagnostic } from './diagnostics.js';
import { causeMessage } from './errors.js';
import { addFlowCoverage } from './flowCoverage.js';
import { normalizeFlowTestRow, queryFlowTestRows } from './flowTestResults.js';
import { queryRecords } from './records.js';
import { ApexOperationError, ApexResponseDecodeError } from './schema/errors.js';
import {
  ApexTestQueueItemRecordSchema,
  AsyncTestRunSummarySchema,
  TestRunSummaryRecordSchema
} from './schema/wire/asyncTests.js';
import { calculatePercentage, transformTestResult } from './testResults.js';
import { ApexTestResultQueryRecordSchema, TestResultSchema } from './testTypes.js';

const operation = 'readAsyncTestResults';
export const API_VERSION_WITH_SETUP_METHODS = 61;
export const supportsSetupMethods = (version: string): boolean => parseFloat(version) >= API_VERSION_WITH_SETUP_METHODS;

export const queryTestRunSummary = Effect.fn('Apex.queryTestRunSummary')(function* (
  connection: Connection,
  testRunId: AsyncApexJobId,
  supportsSetup: boolean
) {
  const fields = [
    'AsyncApexJobId',
    'Status',
    'ClassesCompleted',
    'ClassesEnqueued',
    'MethodsEnqueued',
    'StartTime',
    'EndTime',
    'TestTime',
    ...(supportsSetup ? ['TestSetupTime'] : []),
    'UserId'
  ];
  const records = yield* queryRecords({
    connection,
    operation,
    soql: `SELECT ${fields.join(', ')} FROM ApexTestRunResult WHERE AsyncApexJobId = '${testRunId}'`,
    record: Schema.StructWithRest(TestRunSummaryRecordSchema, [Schema.Record(Schema.String, Schema.Unknown)]),
    tooling: true
  });
  if (records.length > 1) {
    return yield* new ApexOperationError({ operation, message: `Expected one test run summary for ${testRunId}` });
  }
  return records.at(0);
});

export const getTestQueueItems = (connection: Connection, testRunId: AsyncApexJobId, operationName: string) =>
  queryTestQueue(
    connection,
    operationName,
    testRunId,
    'Id, Status, ApexClassId, TestRunResultId',
    ApexTestQueueItemRecordSchema
  );

const mapTestResultsByCategory = (records: readonly ApexTestQueueItemRecord[]) => {
  const [apexTests, flowTests] = Arr.partition(
    records,
    Filter.fromPredicate(record => isNotNull(record.ApexClassId))
  );
  return { apexTestIds: apexTests.map(record => record.Id), flowTestIds: flowTests.map(record => record.Id) };
};

const queryApexResults = (connection: Connection, recordIds: readonly string[], supportsSetup: boolean) =>
  Effect.forEach(
    Iterable.chunksOf(recordIds, QUERY_RECORD_LIMIT),
    chunk =>
      queryRecords({
        connection,
        operation: 'getApexTestResults',
        soql: `SELECT Id, QueueItemId, StackTrace, Message, RunTime, TestTimestamp, AsyncApexJobId, MethodName, Outcome, ApexLogId, ${supportsSetup ? 'IsTestSetup, ' : ''}ApexClass.Id, ApexClass.Name, ApexClass.NamespacePrefix FROM ApexTestResult WHERE QueueItemId IN (${chunk.map(id => `'${id}'`).join(',')})`,
        record: ApexTestResultQueryRecordSchema,
        tooling: true
      }),
    { concurrency: 'unbounded' }
  );

type ApexRow = typeof ApexTestResultQueryRecordSchema.Type;

const qualifiedName = (name: string, namespacePrefix?: string | null): string =>
  namespacePrefix ? `${namespacePrefix}.${name}` : name;

const normalizeApexRow = (row: ApexRow): ApexTestResultDataRaw => {
  const { Id, Name, NamespacePrefix } = row.ApexClass;
  const classFullName = qualifiedName(Name, NamespacePrefix);
  return {
    id: row.Id,
    queueItemId: row.QueueItemId,
    ...(row.StackTrace ? { stackTrace: row.StackTrace } : {}),
    ...(row.Message ? { message: row.Message } : {}),
    ...(row.AsyncApexJobId ? { asyncApexJobId: row.AsyncApexJobId } : {}),
    methodName: row.MethodName,
    outcome: row.Outcome,
    apexLogId: row.ApexLogId,
    ...(row.IsTestSetup ? { isTestSetup: true } : {}),
    apexClass: {
      ...(Id ? { id: Id } : {}),
      name: Name,
      ...(NamespacePrefix ? { namespacePrefix: NamespacePrefix } : {}),
      fullName: classFullName
    },
    runTime: row.RunTime ?? 0,
    ...(row.TestTimestamp ? { testTimestamp: row.TestTimestamp } : {}),
    fullName: row.MethodName ? `${classFullName}.${row.MethodName}` : classFullName,
    ...(row.Message || row.StackTrace
      ? { diagnostic: getDiagnostic({ message: row.Message, stackTrace: row.StackTrace }) }
      : {}),
    category: 'Apex'
  };
};

export const formatAsyncResults = Effect.fn('Apex.formatAsyncResults')(function* ({
  connection,
  queryConnection,
  testRunId,
  records,
  summary,
  startTime,
  supportsSetup,
  codeCoverage,
  beforeAggregateCoverage
}: {
  connection: Connection;
  queryConnection: Connection;
  testRunId: string;
  records: readonly ApexTestQueueItemRecord[];
  summary: Pick<
    typeof TestRunSummaryRecordSchema.Encoded,
    'Status' | 'StartTime' | 'TestTime' | 'TestSetupTime' | 'UserId'
  >;
  startTime: number;
  supportsSetup: boolean;
  codeCoverage: boolean;
  beforeAggregateCoverage?: Effect.Effect<void>;
}) {
  const userId = summary.UserId ?? undefined;
  // Only the synthetic aborted summary uses an empty user ID in the Promise API.
  const reportedUserId =
    isUndefined(userId) || (userId === '' && summary.Status === 'Aborted')
      ? userId
      : yield* Schema.decodeUnknownEffect(UserId)(userId);
  const { apexTestIds, flowTestIds } = mapTestResultsByCategory(records);
  const apex = yield* queryApexResults(queryConnection, apexTestIds, supportsSetup);
  const flowRows = (yield* queryFlowTestRows(connection, flowTestIds, 'getFlowTestResults')).flat();
  const tests = [...apex.flat().map(normalizeApexRow), ...flowRows.map(normalizeFlowTestRow)];
  const passing = Iterable.countBy(tests, test => test.outcome === 'Pass');
  const failing = Iterable.countBy(tests, test => test.outcome === 'Fail' || test.outcome === 'CompileFail');
  const skipped = Iterable.countBy(tests, test => test.outcome === 'Skip');
  const outcome = Match.value({ passing, failing, status: summary.Status }).pipe(
    Match.when(
      ({ failing: count }) => count > 0,
      () => 'Failed' as const
    ),
    Match.when({ passing: 0 }, () => 'Skipped' as const),
    Match.when({ status: 'Completed' }, () => 'Passed' as const),
    Match.orElse(({ status }) => status)
  );

  const result: TestResultRaw = {
    summary: {
      outcome,
      testsRan: tests.length,
      passing,
      failing,
      skipped,
      passRate: calculatePercentage(passing, tests.length),
      failRate: calculatePercentage(failing, tests.length),
      skipRate: calculatePercentage(skipped, tests.length),
      testStartTime: formatStartTime(summary.StartTime ?? undefined, 'ISO'),
      testSetupTimeInMs: summary.TestSetupTime ?? undefined,
      testExecutionTimeInMs: summary.TestTime ?? 0,
      testTotalTimeInMs: summary.TestTime ?? 0,
      commandTimeInMs: (yield* Clock.currentTimeMillis) - startTime,
      hostname: connection.instanceUrl,
      orgId: connection.getAuthInfoFields().orgId ?? '',
      username: connection.getUsername() ?? '',
      testRunId,
      userId: reportedUserId
    },
    tests
  };
  return transformTestResult(
    codeCoverage
      ? yield* addCodeCoverage(connection, result, beforeAggregateCoverage).pipe(
          Effect.flatMap(withApexCoverage => addFlowCoverage(connection, withApexCoverage, { rows: flowRows }))
        )
      : result
  );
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
  }).pipe(Effect.map(supportsSetupMethods));
  const summary = yield* queryTestRunSummary(connection, testRunId, supportsSetup).pipe(
    Effect.filterOrFail(
      isNotUndefined,
      () => new ApexOperationError({ operation, message: `No test run summary found for ${testRunId}` })
    ),
    Effect.flatMap(Schema.decodeUnknownEffect(AsyncTestRunSummarySchema)),
    Effect.catchTag('SchemaError', error =>
      Effect.fail(new ApexResponseDecodeError({ operation, message: 'Invalid query response', cause: error.message }))
    )
  );
  const records = yield* getTestQueueItems(connection, testRunId, operation);
  return yield* formatAsyncResults({
    connection,
    queryConnection: connection,
    testRunId,
    records,
    summary,
    startTime,
    supportsSetup,
    codeCoverage
  }).pipe(
    Effect.map(result => ({
      ...result,
      summary: { ...result.summary, username: connection.getUsername() }
    })),
    Effect.flatMap(Schema.decodeUnknownEffect(TestResultSchema))
  );
});
