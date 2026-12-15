/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { AsyncTestRunSubmitResponse } from '@salesforce/effect-schemas/api/apexRest';
import { AsyncApexJobId } from '@salesforce/effect-schemas/ids';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { AsyncTestResultSchema, type AsyncTestRunEvent } from './schema/asyncTests.js';
import { ApexOperationError, ApexResponseDecodeError } from './schema/errors.js';
import {
  AsyncTestOptionsSchema,
  queueSchema,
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

const request = <A>(action: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: action,
    catch: cause =>
      new ApexOperationError({ operation, message: getErrorMessage(cause), cause: getErrorMessage(cause) })
  });

const decode = <S extends Schema.ConstraintDecoder<unknown, never>>(schema: S, response: unknown) =>
  Schema.decodeUnknownEffect(schema)(response).pipe(
    Effect.mapError(
      cause =>
        new ApexResponseDecodeError({
          operation,
          message: 'Invalid asynchronous test response',
          cause: getErrorMessage(cause)
        })
    )
  );

const abortTestRun = Effect.fn('Apex.abortTestRun')(function* (
  connection: Connection,
  testRunId: typeof AsyncApexJobId.Type
) {
  // Fetch all pages before marking queue items Aborted; those updates can change later query results.
  type QueueItem = Schema.Schema.Type<typeof queueSchema>['records'][number];
  const initialNextRecordsUrl: string | undefined = undefined;
  yield* Stream.paginate<string | undefined, QueueItem, ApexOperationError | ApexResponseDecodeError, never>(
    initialNextRecordsUrl,
    nextRecordsUrl =>
      request(() =>
        isUndefined(nextRecordsUrl)
          ? connection.tooling.query(`SELECT Id, Status FROM ApexTestQueueItem WHERE ParentJobId = '${testRunId}'`)
          : connection.tooling.queryMore(nextRecordsUrl)
      ).pipe(
        Effect.flatMap(response => decode(queueSchema, response)),
        Effect.map(page => [page.records, page.done ? Option.none() : Option.some(page.nextRecordsUrl)] as const)
      )
  ).pipe(
    Stream.filter(record => !isTestRunFinished(record.Status)),
    Stream.runCollect,
    Effect.flatMap(records =>
      records.length === 0
        ? Effect.void
        : request(() =>
            connection.tooling.update(
              'ApexTestQueueItem',
              records.map(record => ({ Id: record.Id, Status: 'Aborted' })),
              { allOrNone: false, allowRecursive: true }
            )
          ).pipe(
            Effect.flatMap(response => decode(updateResultsSchema, response)),
            Effect.flatMap(results =>
              Effect.validate(
                results,
                (result, index) =>
                  result.success ? Effect.void : Effect.fail(`Could not abort test queue item ${records[index].Id}`),
                { discard: true }
              ).pipe(Effect.mapError(messages => new ApexOperationError({ operation, message: messages.join('; ') })))
            )
          )
    )
  );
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

const pollTestRun = (
  connection: Connection,
  testRunId: typeof AsyncApexJobId.Type,
  polling: AsyncTestPollingOptions,
  pending: Ref.Ref<boolean>
): AsyncTestRun['stream'] =>
  Stream.fromEffectSchedule(
    getTestRunProgress(connection, testRunId),
    Schedule.spaced(polling.interval ?? DEFAULT_POLL_INTERVAL)
  ).pipe(
    Stream.takeUntil(event => isTestRunFinished(event.status)),
    Stream.flatMap(
      (event): Stream.Stream<AsyncTestRunEvent, ApexOperationError | ApexResponseDecodeError> =>
        isTestRunFinished(event.status)
          ? Stream.fromEffect(
              Ref.set(pending, false).pipe(
                Effect.as(
                  AsyncTestResultSchema.make({
                    testRunId,
                    result: {
                      status: event.status,
                      classesCompleted: event.classesCompleted,
                      classesEnqueued: event.classesEnqueued
                    }
                  })
                )
              )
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
    Effect.uninterruptible(
      request(() =>
        connection.tooling.request({
          method: 'POST',
          url: `${connection.tooling._baseUrl()}/runTestsAsynchronous`,
          body: JSON.stringify(encodedOptions),
          headers: { 'content-type': 'application/json' }
        })
      ).pipe(
        Effect.flatMap(response => decode(AsyncTestRunSubmitResponse, response)),
        Effect.map(id => AsyncApexJobId.make(id))
      )
    ),
    testRunId => cancelTestRun(connection, testRunId, pending).pipe(Effect.orDie)
  );
  return {
    id,
    stream: pollTestRun(connection, id, polling, pending),
    cancel: () => cancelTestRun(connection, id, pending)
  } satisfies AsyncTestRun;
});
