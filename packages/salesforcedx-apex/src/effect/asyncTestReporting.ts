/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  ApexTestProgressReporter,
  ApexTestProgressValue,
  ApexTestQueueItem,
  AsyncTestArrayConfiguration,
  AsyncTestConfiguration,
  TestResult,
  TestRunIdResult
} from '../tests/apiTypes.js';
import type { CancellationToken } from '../tests/cancellation.js';
import { AuthInfo, Connection, Logger, LoggerLevel } from '@salesforce/core';
import { ApexTestQueueItemId, AsyncApexJobId } from '@salesforce/effect-schemas/ids';
import { isUnknownError } from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isNull, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nls } from '../i18n/index.js';
import { stringifyTestResultChunks } from '../streaming/testResultStringify.js';
import {
  API_VERSION_WITH_SETUP_METHODS,
  formatAsyncResults,
  getApexTestResults as readApexBatches,
  getAsyncTestResults as readAsyncBatches,
  getFlowTestResults as readFlowBatches,
  getTestQueueItems,
  queryTestRunSummary,
  supportsSetupMethods
} from './asyncTestResults.js';
import { abortTestRun, pollUntilComplete, submitAsyncTestRun } from './asyncTests.js';
import { causeMessage } from './errors.js';
import { FileOutput } from './fileOutput.js';
import { queryRecords } from './records.js';
import { ApexOperationError, ApexTestRunCancelledError } from './schema/errors.js';
import { ApexTestQueueItemRecordSchema, AsyncTestIdListsSchema } from './schema/wire/asyncTests.js';
import { getTestRunProgress, isTestRunFinished } from './testRunProgress.js';

const pollingInterval = Duration.seconds(1);
const pollingTimeout = Duration.hours(4);
const reportProgress = (progress: ApexTestProgressReporter | undefined, event: ApexTestProgressValue) =>
  Effect.sync(() => progress?.report(event));

export const supportsTestSetupFeature = (connection: Connection) =>
  Effect.tryPromise({
    try: () => connection.retrieveMaxApiVersion(),
    catch: () =>
      new ApexOperationError({ operation: 'supportsTestSetupFeature', message: 'Error retrieving max api version' })
  }).pipe(Effect.map(supportsSetupMethods));

export const cloneConnectionWithNewVersion = Effect.fn('Apex.cloneConnectionWithNewVersion')(function* (
  connection: Connection,
  version: string
) {
  return yield* Effect.tryPromise({
    try: () =>
      AuthInfo.create({ username: connection.getUsername() }).then(authInfo =>
        Connection.create({ authInfo, connectionOptions: { ...connection.getConnectionOptions(), version } })
      ),
    catch: cause =>
      new ApexOperationError({
        operation: 'cloneConnectionWithNewVersion',
        message: `Error creating new connection with API version ${version}: ${causeMessage(cause)}`
      })
  });
});

export const defineApiVersion = Effect.fn('Apex.defineApiVersion')(function* (connection: Connection) {
  const maxVersion = yield* Effect.tryPromise(() => connection.retrieveMaxApiVersion());
  return parseFloat(connection.getApiVersion()) < API_VERSION_WITH_SETUP_METHODS && supportsSetupMethods(maxVersion)
    ? yield* cloneConnectionWithNewVersion(connection, maxVersion)
    : connection;
});

const resultQueryConnection = (connection: Connection, queueItem: ApexTestQueueItem) =>
  queueItem.records.length > 0 ? defineApiVersion(connection) : Effect.succeed(connection);

export const getApexTestResults = (connection: Connection, ids: readonly string[], supportsSetup: boolean) =>
  defineApiVersion(connection).pipe(
    Effect.flatMap(versionedConnection => readApexBatches(versionedConnection, ids, supportsSetup))
  );

export const getFlowTestResults = (connection: Connection, ids: readonly string[]) =>
  defineApiVersion(connection).pipe(Effect.flatMap(versionedConnection => readFlowBatches(versionedConnection, ids)));

export const getAsyncTestResults = Effect.fn('Apex.getAsyncTestResults')(function* (
  connection: Connection,
  queueItem: ApexTestQueueItem
) {
  const supportsSetup = yield* supportsTestSetupFeature(connection);
  return yield* resultQueryConnection(connection, queueItem).pipe(
    Effect.flatMap(queryConnection => readAsyncBatches(queryConnection, queueItem.records, supportsSetup))
  );
});

export const isJobIdForFlowTestRun = Effect.fn('Apex.isJobIdForFlowTestRun')(
  function* (connection: Connection, testRunId: string) {
    const id = yield* Schema.decodeUnknownEffect(ApexTestQueueItemId)(testRunId);
    return yield* queryRecords({
      connection,
      operation: 'isJobIdForFlowTestRun',
      soql: `SELECT ApexClassId FROM ApexTestQueueItem WHERE Id = '${id}'`,
      record: Schema.Struct({ ApexClassId: ApexTestQueueItemRecordSchema.fields.ApexClassId }),
      tooling: true
    }).pipe(Effect.map(records => records.some(record => isNull(record.ApexClassId))));
  },
  Effect.orElseSucceed(() => false)
);

export const checkRunStatus = Effect.fn('Apex.checkRunStatus')(function* (
  connection: Connection,
  testRunId: string,
  progress?: ApexTestProgressReporter,
  aborted = false
) {
  const operation = 'AsyncTests.checkRunStatus';
  const id = yield* Schema.decodeUnknownEffect(AsyncApexJobId)(testRunId);
  const supportsSetup = yield* supportsTestSetupFeature(connection);
  yield* reportProgress(progress, {
    type: 'FormatTestResultProgress',
    value: 'retrievingTestRunSummary',
    message: nls.localize('retrievingTestRunSummary')
  });
  const missingSummaryError = () =>
    new ApexOperationError({
      operation,
      message: nls.localize('noTestResultSummary', testRunId)
    });
  const testRunSummary = yield* defineApiVersion(connection).pipe(
    Effect.flatMap(versionedConnection => queryTestRunSummary(versionedConnection, id, supportsSetup)),
    Effect.catch(error => {
      const message = isUnknownError(error) ? causeMessage(error.cause) : error.message;
      return Effect.fail(
        message.includes('The requested resource does not exist')
          ? new ApexOperationError({
              operation,
              message: `Test run with ID ${testRunId} does not exist. The test run may have been deleted, expired, or never created successfully.`
            })
          : missingSummaryError()
      );
    })
  );
  if (isUndefined(testRunSummary)) {
    if (!aborted) return yield* missingSummaryError();
    // Tooling can omit the summary when a just-submitted run is aborted.
    const now = yield* DateTime.now;
    return {
      testsComplete: true,
      testRunSummary: {
        AsyncApexJobId: id,
        Status: 'Aborted' as const,
        StartTime: DateTime.formatIso(now),
        TestTime: 0,
        UserId: '' as const
      }
    };
  }
  return { testsComplete: isTestRunFinished(testRunSummary.Status), testRunSummary };
});

export const abortRunWithProgress = Effect.fn('Apex.abortRunWithProgress')(function* (
  connection: Connection,
  testRunId: string,
  progress?: ApexTestProgressReporter
) {
  const id = yield* Schema.decodeUnknownEffect(AsyncApexJobId)(testRunId);
  yield* reportProgress(progress, {
    type: 'AbortTestRunProgress',
    value: 'abortingTestRun',
    message: nls.localize('abortingTestRun', testRunId),
    testRunId
  });
  const aborted = yield* abortTestRun(connection, id);
  yield* reportProgress(progress, {
    type: 'AbortTestRunProgress',
    value: 'abortingTestRunRequested',
    message: nls.localize('abortingTestRunRequested', testRunId),
    testRunId
  });
  return aborted;
});

export const writeAsyncResultsToFile = Effect.fn('Apex.writeAsyncResultsToFile')(function* (
  formattedResults: TestResult,
  runId: string
) {
  const fileOutput = yield* FileOutput;
  const outputDirectory = join(tmpdir(), runId);
  yield* fileOutput.createDirectory(outputDirectory);
  return yield* fileOutput.writeFile(
    outputDirectory,
    'rawResults.json',
    Stream.fromIterable(stringifyTestResultChunks(formattedResults, { includeSetup: true }))
  );
});

export const formatReportedResults = Effect.fn('Apex.formatReportedResults')(function* (
  connection: Connection,
  { runId, queueItem }: { runId: string; queueItem: ApexTestQueueItem },
  startTime: number,
  codeCoverage: boolean,
  summary: Parameters<typeof formatAsyncResults>[0]['summary'],
  progress?: ApexTestProgressReporter
) {
  const supportsSetup = yield* supportsTestSetupFeature(connection);
  const queryConnection = yield* resultQueryConnection(connection, queueItem);
  return yield* formatAsyncResults({
    connection,
    queryConnection,
    testRunId: runId,
    records: queueItem.records,
    summary,
    startTime,
    supportsSetup,
    codeCoverage,
    beforeAggregateCoverage: reportProgress(progress, {
      type: 'FormatTestResultProgress',
      value: 'queryingForAggregateCodeCoverage',
      message: nls.localize('queryingForAggregateCodeCoverage')
    })
  });
});

const formatAndWriteResults = Effect.fn('Apex.formatAndWriteAsyncResults')(function* (
  connection: Connection,
  runId: AsyncApexJobId,
  queueItem: ApexTestQueueItem,
  codeCoverage: boolean,
  summary: Parameters<typeof formatAsyncResults>[0]['summary'],
  progress?: ApexTestProgressReporter
) {
  const formatted = yield* formatReportedResults(
    connection,
    { runId, queueItem },
    yield* Clock.currentTimeMillis,
    codeCoverage,
    summary,
    progress
  );
  const logger = Logger.childFromRoot('AsyncTests');
  if (logger.shouldLog(LoggerLevel.DEBUG)) {
    const outputPath = yield* writeAsyncResultsToFile(formatted, runId);
    logger.debug(`Raw results written to: ${outputPath}`);
  }
  return formatted;
});

const readQueue = Effect.fn('Apex.readAsyncTestQueue')(function* (
  connection: Connection,
  id: AsyncApexJobId,
  operation: string,
  done: boolean
) {
  const records = yield* getTestQueueItems(connection, id, operation);
  if (records.length === 0) {
    return yield* new ApexOperationError({ operation, message: `No test queue items found for test run ID: ${id}` });
  }
  return { done, totalSize: records.length, records: [...records] };
});

const pollSubmittedRun = Effect.fn('Apex.pollSubmittedRun')(function* (
  connection: Connection,
  id: AsyncApexJobId,
  progress?: ApexTestProgressReporter
) {
  const { status, classesCompleted, classesEnqueued } = yield* getTestRunProgress(connection, id);
  yield* reportProgress(progress, {
    type: 'PollingClientProgress',
    value: 'pollingProcessingTestRun',
    message: nls.localize('pollingProcessingTestRun', id),
    testRunId: id,
    classesCompleted,
    classesEnqueued
  });
  return yield* readQueue(connection, id, 'AsyncTests.runTests', isTestRunFinished(status));
});

const cancellationError = () => new ApexTestRunCancelledError({ message: nls.localize('testRunCancelled') });

export const runTests = Effect.fn('Apex.runTests')(function* (
  connection: Connection,
  options: AsyncTestConfiguration | AsyncTestArrayConfiguration,
  {
    codeCoverage,
    exitOnTestRunId,
    progress,
    token,
    timeout = pollingTimeout,
    interval = pollingInterval
  }: {
    codeCoverage: boolean;
    exitOnTestRunId: boolean;
    progress?: ApexTestProgressReporter;
    token?: CancellationToken;
    timeout?: Duration.Input;
    interval?: Duration.Input;
  }
) {
  // The CLI sends its existing payload as-is after checking the comma-separated IDs.
  yield* Schema.decodeUnknownEffect(AsyncTestIdListsSchema)(options);
  const testRunId = yield* submitAsyncTestRun(connection, options);
  if (exitOnTestRunId) return { testRunId } satisfies TestRunIdResult;
  if (token?.isCancellationRequested) return yield* cancellationError();

  const queue = yield* pollUntilComplete(
    Effect.suspend(() =>
      token?.isCancellationRequested ? Effect.succeed(undefined) : pollSubmittedRun(connection, testRunId, progress)
    ),
    item => isUndefined(item) || item.done,
    interval,
    timeout
  );
  // Abort outside the polling timeout, even if the last status query took until the deadline.
  const cancelled = Option.isSome(queue) ? isUndefined(queue.value) : token?.isCancellationRequested;
  const aborted = cancelled ? yield* abortRunWithProgress(connection, testRunId, progress) : false;
  if (Option.isNone(queue)) {
    const logger = Logger.childFromRoot('AsyncTests');
    logger.debug(`Polling timed out for test run ${testRunId}. Returning test run ID for later result retrieval.`);
    logger.info(nls.localize('runTestReportCommand', [testRunId, connection.getUsername() ?? '']));
    return { testRunId } satisfies TestRunIdResult;
  }

  const { testRunSummary } = yield* checkRunStatus(connection, testRunId, progress, aborted);
  return yield* formatAndWriteResults(
    connection,
    testRunId,
    queue.value ?? { done: true, totalSize: 0, records: [] },
    codeCoverage,
    testRunSummary,
    progress
  );
});

export const reportAsyncResults = Effect.fn('Apex.reportAsyncResults')(function* (
  connection: Connection,
  testRunId: string,
  codeCoverage: boolean,
  token?: CancellationToken
) {
  const operation = 'AsyncTests.reportAsyncResults';
  const id = yield* Schema.decodeUnknownEffect(AsyncApexJobId)(testRunId);
  const { testRunSummary } = yield* pollUntilComplete(
    checkRunStatus(connection, id),
    result => result.testsComplete || Boolean(token?.isCancellationRequested),
    pollingInterval,
    pollingTimeout
  ).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            new ApexOperationError({
              operation,
              message: 'Timed out while waiting for the asynchronous test run to complete'
            })
          ),
        onSome: Effect.succeed
      })
    )
  );
  if (token?.isCancellationRequested) return yield* cancellationError();

  return yield* readQueue(connection, id, operation, true).pipe(
    Effect.flatMap(queue => formatAndWriteResults(connection, id, queue, codeCoverage, testRunSummary))
  );
});
