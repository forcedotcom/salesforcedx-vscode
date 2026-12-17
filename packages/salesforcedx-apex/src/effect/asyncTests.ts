/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { AsyncTestArrayConfiguration, AsyncTestConfiguration } from '../tests/apiTypes.js';
import type { Connection } from '@salesforce/core';
import { AsyncTestRunSubmitResponse } from '@salesforce/effect-schemas/api/apexRest';
import type { AsyncApexJobId } from '@salesforce/effect-schemas/ids';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { causeMessage } from './errors.js';
import { queryRecords } from './records.js';
import { AsyncTestResultSchema, type AsyncTestRunEvent } from './schema/asyncTests.js';
import { ApexOperationError, ApexResponseDecodeError } from './schema/errors.js';
import {
  AsyncTestOptionsSchema,
  QueueStatusRecordSchema,
  updateResultsSchema,
  type AsyncTestOptions
} from './schema/wire/asyncTests.js';
import { getTestRunProgress, isTestRunFinished } from './testRunProgress.js';

const operation = 'runTestAsynchronous';

/** Override the default two-second delay between status queries. */
export type AsyncTestPollingOptions = {
  interval?: Duration.Input;
};

const DEFAULT_POLL_INTERVAL = Duration.seconds(2);

/** The accepted Salesforce run ID and its lazy progress/result stream. */
export type AsyncTestRun = {
  readonly id: typeof AsyncApexJobId.Type;
  readonly stream: Stream.Stream<AsyncTestRunEvent, ApexOperationError | ApexResponseDecodeError>;
  readonly cancel: () => Effect.Effect<void, ApexOperationError | ApexResponseDecodeError>;
};

const requestError = (cause: unknown) =>
  new ApexOperationError({ operation, message: causeMessage(cause), cause: causeMessage(cause) });

const responseError = (cause: string | undefined) =>
  new ApexResponseDecodeError({ operation, message: 'Invalid asynchronous test response', cause });

export const submitAsyncTestRun = Effect.fn('Apex.submitAsyncTestRun')(function* (
  connection: Connection,
  options: typeof AsyncTestOptionsSchema.Encoded | AsyncTestConfiguration | AsyncTestArrayConfiguration
) {
  return yield* Effect.tryPromise(() =>
    Promise.resolve(
      connection.tooling.request({
        method: 'POST',
        url: `${connection.tooling._baseUrl()}/runTestsAsynchronous`,
        body: JSON.stringify(options),
        headers: { 'content-type': 'application/json' }
      })
    )
  ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(AsyncTestRunSubmitResponse)));
});

export const queryTestQueue = <A>(
  connection: Connection,
  operationName: string,
  testRunId: AsyncApexJobId,
  fields: string,
  record: Schema.ConstraintDecoder<A, never>
) =>
  queryRecords({
    connection,
    operation: operationName,
    soql: `SELECT ${fields} FROM ApexTestQueueItem WHERE ParentJobId = '${testRunId}'`,
    record,
    tooling: true
  });

export const abortTestRun = Effect.fn('Apex.abortTestRun')(function* (
  connection: Connection,
  testRunId: AsyncApexJobId
) {
  // Fetch all pages before marking queue items Aborted; those updates can change later query results.
  const records = yield* queryTestQueue(connection, operation, testRunId, 'Id, Status', QueueStatusRecordSchema).pipe(
    Effect.catchTag('ApexResponseDecodeError', error => Effect.fail(responseError(error.cause))),
    Effect.map(items => items.filter(record => !isTestRunFinished(record.Status)))
  );
  if (records.length === 0) return false;

  const results = yield* Effect.tryPromise({
    try: () =>
      connection.tooling.update(
        'ApexTestQueueItem',
        records.map(record => ({ Id: record.Id, Status: 'Aborted' })),
        { allOrNone: false, allowRecursive: true }
      ),
    catch: requestError
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(updateResultsSchema)),
    Effect.catchTag('SchemaError', error => Effect.fail(responseError(error.message)))
  );
  yield* Effect.validate(
    records,
    ({ Id }, index) => (results[index]?.success ? Effect.void : Effect.fail(`Could not abort test queue item ${Id}`)),
    { discard: true }
  ).pipe(Effect.mapError(messages => new ApexOperationError({ operation, message: messages.join('; ') })));
  return true;
});

const cancelTestRun = Effect.fn('Apex.cancelTestRun')(function* (
  connection: Connection,
  testRunId: typeof AsyncApexJobId.Type,
  pending: Ref.Ref<boolean>
) {
  const shouldAbort = yield* Ref.getAndSet(pending, false);
  if (!shouldAbort) return;

  yield* abortTestRun(connection, testRunId).pipe(Effect.tapError(() => Ref.set(pending, true)));
});

const pollTestRun = <A, E>(read: Effect.Effect<A, E>, interval: Duration.Input) =>
  Stream.fromEffectSchedule(read, Schedule.spaced(interval));

export const pollUntilComplete = <A, E>(
  read: Effect.Effect<A, E>,
  isComplete: (result: A) => boolean,
  interval: Duration.Input,
  timeout: Duration.Input
) =>
  pollTestRun(read, interval).pipe(
    Stream.filter(isComplete),
    Stream.runHead,
    Effect.timeoutOption(timeout),
    Effect.map(Option.flatten)
  );

const streamRunProgress = (
  connection: Connection,
  testRunId: typeof AsyncApexJobId.Type,
  polling: AsyncTestPollingOptions,
  pending: Ref.Ref<boolean>
): AsyncTestRun['stream'] =>
  pollTestRun(getTestRunProgress(connection, testRunId), polling.interval ?? DEFAULT_POLL_INTERVAL).pipe(
    Stream.takeUntil(event => isTestRunFinished(event.status)),
    Stream.flatMap(
      (event): Stream.Stream<AsyncTestRunEvent, ApexOperationError | ApexResponseDecodeError> =>
        isTestRunFinished(event.status)
          ? pending.pipe(
              Ref.set(false),
              Effect.as(
                AsyncTestResultSchema.make({
                  testRunId,
                  result: {
                    status: event.status,
                    classesCompleted: event.classesCompleted,
                    classesEnqueued: event.classesEnqueued
                  }
                })
              ),
              Stream.fromEffect
            )
          : Stream.succeed(event)
    ),
    Stream.withSpan('Apex.pollTestRun')
  );

/** Submit an async run; poll lazily and abort it if the enclosing scope closes before the stream finishes. */
export const runTestAsynchronous = Effect.fn('Apex.runTestAsynchronous')(function* (
  connection: Connection,
  options: AsyncTestOptions,
  polling: AsyncTestPollingOptions = {}
) {
  const encodedOptions = yield* Schema.encodeUnknownEffect(AsyncTestOptionsSchema)(options).pipe(
    Effect.mapError(
      cause =>
        new ApexOperationError({
          operation,
          message: 'Invalid asynchronous test options',
          cause: cause.message
        })
    )
  );
  const pending = yield* Ref.make(true);
  const id = yield* Effect.acquireRelease(
    submitAsyncTestRun(connection, encodedOptions).pipe(
      Effect.catchTags({
        UnknownError: ({ cause }) => Effect.fail(requestError(cause)),
        SchemaError: error => Effect.fail(responseError(error.message))
      }),
      Effect.uninterruptible
    ),
    testRunId => cancelTestRun(connection, testRunId, pending).pipe(Effect.orDie)
  );
  return {
    id,
    stream: streamRunProgress(connection, id, polling, pending),
    cancel: () => cancelTestRun(connection, id, pending)
  } satisfies AsyncTestRun;
});
