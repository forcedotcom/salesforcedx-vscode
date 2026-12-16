/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  ApexLogId,
  getLogBody,
  listLogs,
  streamLogs,
  type ApexLogQueryError,
  type ListLogsOptions as ApexListLogsOptions,
  type StreamLogsOptions
} from '@salesforce/apex-node/effect';
import {
  ApexLogBodyFetchError,
  ApexLogListItem,
  ApexLogService,
  ConnectionService,
  FieldError,
  SoqlError,
  TargetOrgRef,
  type ApexLogStreamEvent,
  type ConnectionError,
  type ListLogsOptions
} from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { ConnectionHost } from './connectionHost.js';
import { refineSoqlError } from './queryExecute.js';
import { makePreventOrgChanges } from './targetOrgGuard.js';

const refineLogQueryError = (error: ApexLogQueryError) => {
  const refined = refineSoqlError(error.soql, error.cause);
  return Schema.is(SoqlError)(refined) || Schema.is(FieldError)(refined)
    ? refined
    : new Cause.UnknownError(error.cause);
};
const connectionFailure = (error: ConnectionError) => Stream.succeed<ApexLogStreamEvent>({ _tag: 'QueryError', error });

export const ApexLogServiceLayer = Layer.effect(
  ApexLogService,
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const host = yield* ConnectionHost;
    const targetOrgRef = yield* TargetOrgRef;
    return ApexLogService.of({
      // Keep the existing V2/legacy default; apex-node's unbounded default belongs to streamLogs.
      listLogs: Effect.fn('ApexLogService.listLogs')(
        (limit = 25, options?: ListLogsOptions) =>
          connections.getConnection().pipe(
            Effect.flatMap(connection =>
              listLogs(connection, { ...options, limit: options?.noLimit ? undefined : limit })
            ),
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ApexLogListItem))),
            Effect.catchTag('ApexLogQueryError', error => error.pipe(refineLogQueryError, Effect.fail))
          ),
        // Cancel waiting SDK pages on identity changes before their continuations can start.
        program =>
          makePreventOrgChanges(host.messages.orgChanged)(program).pipe(
            Effect.provideService(TargetOrgRef, targetOrgRef),
            Effect.provideService(ConnectionService, connections)
          )
      ),
      getLogBody: Effect.fn('ApexLogService.getLogBody')((logId: string) =>
        connections.getConnection().pipe(
          Effect.flatMap(connection =>
            Schema.decodeUnknownEffect(ApexLogId)(logId).pipe(
              Effect.flatMap(id => getLogBody(connection, id)),
              Effect.catchTag('SchemaError', cause =>
                Effect.fail(new ApexLogBodyFetchError({ message: cause.message, cause }))
              )
            )
          )
        )
      ),
      streamLogs: <R, Output>(options: StreamLogsOptions<R, Output>) =>
        Stream.fromEffectSchedule(Effect.void, options.schedule).pipe(
          Stream.zipWithIndex,
          Stream.filterMapEffect(([, index]) =>
            (options.pollOptions?.(index) ?? Effect.succeed(Option.some<ApexListLogsOptions>({}))).pipe(
              Effect.map(value => Result.fromOption(value, () => undefined))
            )
          ),
          Stream.flatMap(filters =>
            Stream.unwrap(
              connections.getConnection().pipe(
                Effect.result,
                Effect.map(result =>
                  Result.isFailure(result)
                    ? connectionFailure(result.failure)
                    : streamLogs(result.success, {
                        ...options,
                        schedule: Schedule.recurs(0),
                        pollOptions: () => Effect.succeed(Option.some(filters))
                      }).pipe(
                        Stream.map(event =>
                          Match.value(event).pipe(
                            Match.tagsExhaustive({
                              Log: value => value,
                              BodyError: value => value,
                              QueryError: ({ error }) => ({
                                _tag: 'QueryError' as const,
                                error: Match.value(error).pipe(
                                  Match.tagsExhaustive({
                                    ApexLogQueryError: refineLogQueryError,
                                    SchemaError: value => value
                                  })
                                )
                              })
                            })
                          )
                        )
                      )
                )
              )
            )
          )
        )
    });
  })
);
