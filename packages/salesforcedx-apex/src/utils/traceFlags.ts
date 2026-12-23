/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { TraceFlagForEntity } from '../effect/schema/wire/traceFlags';
import type { Connection } from '@salesforce/core';
import { DebugLevelId, TraceFlagId, UserId } from '@salesforce/effect-schemas/ids';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { queryRecords } from '../effect/records';
import { ApexOperationError, ApexToolingMutationError } from '../effect/schema/errors';
import {
  createDebugLevel,
  createTraceFlag,
  extendTraceFlag,
  findDebugLevel,
  getTraceFlagForEntity,
  traceFlagExpirationDate,
  updateDebugLevel,
  updateTraceFlag
} from '../effect/traceFlags';
import { nls } from '../i18n';
import { DEFAULT_DEBUG_LEVEL_NAME, LOG_TIMER_LENGTH_MINUTES, LOG_TYPE } from '../logs/constants';
import { escapeXml } from './authUtil';

/** Unwrap outside the runtime so CLI errors do not acquire a FiberFailure prefix. */
const run = async <A, E extends { readonly message: string }>(operation: Effect.Effect<A, E>): Promise<A> =>
  operation.pipe(Effect.result, Effect.runPromise).then(
    Result.match({
      onFailure: error => {
        throw new Error(error.message);
      },
      onSuccess: value => value
    })
  );

const cliDebugLevels = { ApexCode: 'FINEST', Visualforce: 'FINER' } as const;
const cliDuration = Duration.minutes(LOG_TIMER_LENGTH_MINUTES);
const NamedTraceFlagWrite = Schema.TaggedUnion({
  CreateTraceFlag: { debugLevelId: DebugLevelId },
  UpdateTraceFlag: {
    traceFlagId: TraceFlagId,
    debugLevelId: DebugLevelId,
    expirationDate: Schema.optional(Schema.String)
  }
});

// CLI intentionally creates its default level; it does not reuse a same-named level.
const createDefaultDebugLevel = (connection: Connection): Promise<DebugLevelId> =>
  run(
    createDebugLevel(connection, {
      DeveloperName: DEFAULT_DEBUG_LEVEL_NAME,
      MasterLabel: DEFAULT_DEBUG_LEVEL_NAME,
      ...cliDebugLevels
    }).pipe(
      Effect.catchTag('ApexToolingMutationError', error =>
        Effect.fail(
          new ApexToolingMutationError({
            operation: error.operation,
            message: nls.localize('trace_flags_failed_to_create_debug_level')
          })
        )
      )
    )
  );

const getUserIdOrThrow = async (connection: Connection, username: string): Promise<UserId> => {
  const escapedUsername = escapeXml(username);
  const [user] = await run(
    queryRecords({
      connection,
      operation: 'getTraceFlagUserId',
      soql: `SELECT Id FROM User WHERE username='${escapedUsername}'`,
      record: Schema.Struct({ Id: UserId })
    })
  );

  if (!user) {
    throw new Error(nls.localize('trace_flags_unknown_user'));
  }
  return user.Id;
};

export const getLogUserId = async (connection: Connection): Promise<UserId> => {
  const userId = Schema.decodeUnknownOption(UserId)(connection.getAuthInfoFields().userId);
  if (Option.isSome(userId)) return userId.value;

  const username = connection.getUsername();
  if (!username) throw new Error(nls.localize('error_no_default_username'));
  return getUserIdOrThrow(connection, username);
};

/** Chooses the write for a named level without changing any debug level categories. */
export const namedTraceFlagWrite = (traceFlag: Option.Option<TraceFlagForEntity>) =>
  Option.map((debugLevelId: DebugLevelId) =>
    traceFlag.pipe(
      Option.match({
        onNone: () => NamedTraceFlagWrite.cases.CreateTraceFlag.make({ debugLevelId }),
        onSome: ({ Id, ExpirationDate }) =>
          NamedTraceFlagWrite.cases.UpdateTraceFlag.make({
            traceFlagId: Id,
            debugLevelId,
            expirationDate: ExpirationDate
          })
      })
    )
  );

/** CLI policy adapter; Tooling operations and expiration mechanics live in the Effect API. */
export const ensureTraceFlags = async (connection: Connection, debugLevelName?: string): Promise<boolean> => {
  const username = connection.getUsername();
  if (!username) {
    throw new Error(nls.localize('error_no_default_username'));
  }

  const userId = await getUserIdOrThrow(connection, username);
  const traceFlag = await run(getTraceFlagForEntity(connection, userId, LOG_TYPE, 'CreatedDate'));
  if (debugLevelName) {
    return findDebugLevel(connection, debugLevelName).pipe(
      Effect.map(namedTraceFlagWrite(traceFlag)),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new ApexOperationError({
                operation: 'findDebugLevel',
                message: nls.localize('trace_flags_failed_to_find_debug_level', debugLevelName)
              })
            ),
          onSome: write =>
            NamedTraceFlagWrite.match(write, {
              CreateTraceFlag: ({ debugLevelId }) =>
                createTraceFlag(connection, userId, debugLevelId, cliDuration, LOG_TYPE).pipe(Effect.as(true)),
              UpdateTraceFlag: ({ traceFlagId, debugLevelId, expirationDate }) =>
                updateTraceFlag(connection, traceFlagId, {
                  debugLevelId,
                  expirationDate: traceFlagExpirationDate(expirationDate, cliDuration)
                }).pipe(Effect.as(true))
            })
        })
      ),
      run
    );
  }

  if (Option.isSome(traceFlag)) {
    return run(
      Schema.decodeUnknownEffect(DebugLevelId)(traceFlag.value.DebugLevelId).pipe(
        Effect.flatMap(debugLevelId => updateDebugLevel(connection, debugLevelId, cliDebugLevels)),
        Effect.flatMap(() => extendTraceFlag(connection, traceFlag.value, cliDuration)),
        Effect.as(true),
        Effect.catchTag('ApexToolingMutationError', () => Effect.succeed(false))
      )
    );
  }

  return run(
    createTraceFlag(connection, userId, await createDefaultDebugLevel(connection), cliDuration, LOG_TYPE).pipe(
      Effect.as(true),
      Effect.catchTag('ApexToolingMutationError', () => Effect.succeed(false))
    )
  );
};
