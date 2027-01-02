/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { selectDebugLevel } from '@salesforce/effect-schemas/api/toolingRest';
import { DebugLevelId, TraceFlagId } from '@salesforce/effect-schemas/ids';
import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { createRecord, deleteRecord, queryRecords, updateRecord } from './records.js';
import { type TraceFlagEntityId } from './schema/salesforceId.js';
import {
  CreateDebugLevelSchema,
  DebugLevelRecordSchema,
  TraceFlagForEntitySchema,
  TraceFlagRecordSchema,
  UpdateDebugLevelSchema,
  type CreateDebugLevel,
  type TraceFlagForEntity,
  type TraceFlagLogType,
  type UpdateDebugLevel
} from './schema/wire/traceFlags.js';

const quote = (value: string): string => value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");

export const getTraceFlags = Effect.fn('Apex.getTraceFlags')((connection: Connection) =>
  queryRecords({
    connection,
    operation: 'getTraceFlags',
    soql: 'SELECT Id, LogType, StartDate, ExpirationDate, DebugLevelId, DebugLevel.DeveloperName, TracedEntityId FROM TraceFlag',
    record: TraceFlagRecordSchema,
    tooling: true
  })
);

/** Finds the newest matching entity flag. CLI policy selects CreatedDate; other callers select ExpirationDate. */
export const getTraceFlagForEntity = Effect.fn('Apex.getTraceFlagForEntity')(
  (
    connection: Connection,
    entityId: TraceFlagEntityId,
    logType: TraceFlagLogType = 'DEVELOPER_LOG',
    orderBy: 'CreatedDate' | 'ExpirationDate' = 'ExpirationDate'
  ) =>
    queryRecords({
      connection,
      operation: 'getTraceFlagForEntity',
      soql: `SELECT Id, StartDate, ExpirationDate, DebugLevelId, DebugLevel.DeveloperName FROM TraceFlag WHERE LogType='${quote(logType)}' AND TracedEntityId='${quote(entityId)}' ORDER BY ${orderBy} DESC LIMIT 1`,
      record: TraceFlagForEntitySchema,
      tooling: true
    }).pipe(Effect.map(Arr.head))
);

export const getDebugLevels = Effect.fn('Apex.getDebugLevels')((connection: Connection) =>
  queryRecords({
    connection,
    operation: 'getDebugLevels',
    soql: `SELECT ${Object.keys(DebugLevelRecordSchema.fields).join(', ')} FROM DebugLevel`,
    record: DebugLevelRecordSchema,
    tooling: true
  })
);

export const findDebugLevel = Effect.fn('Apex.findDebugLevel')((connection: Connection, developerName: string) =>
  queryRecords({
    connection,
    operation: 'findDebugLevel',
    soql: `SELECT Id FROM DebugLevel WHERE DeveloperName = '${quote(developerName)}' LIMIT 1`,
    record: Schema.Struct({ Id: DebugLevelId }),
    tooling: true
  }).pipe(Effect.map(records => Arr.head(records).pipe(Option.map(record => record.Id))))
);

const debugLevelWriteFields = (
  connection: Connection,
  payload: CreateDebugLevel | UpdateDebugLevel,
  schema: typeof CreateDebugLevelSchema | typeof UpdateDebugLevelSchema
) => {
  const supported = selectDebugLevel(Number.parseFloat(connection.getApiVersion?.() ?? '')).fields;
  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => Object.hasOwn(schema.fields, key) && Object.hasOwn(supported, key))
  );
};

/** Includes DataAccess only on API versions that support it (63+). */
export const debugLevelCreateFields = (connection: Connection, payload: CreateDebugLevel) =>
  debugLevelWriteFields(connection, payload, CreateDebugLevelSchema);

/** DataAccess is excluded from updates regardless of API version. */
export const debugLevelUpdateFields = (connection: Connection, payload: UpdateDebugLevel) =>
  debugLevelWriteFields(connection, payload, UpdateDebugLevelSchema);

export const createDebugLevel = Effect.fn('Apex.createDebugLevel')(function* (
  connection: Connection,
  payload: CreateDebugLevel
) {
  const record = yield* createRecord({
    connection,
    operation: 'createDebugLevel',
    type: 'DebugLevel',
    fields: debugLevelCreateFields(connection, payload),
    idSchema: DebugLevelId
  }).pipe(Effect.uninterruptible);
  return record.id;
});

export const updateDebugLevel = Effect.fn('Apex.updateDebugLevel')(function* (
  connection: Connection,
  debugLevelId: DebugLevelId,
  payload: UpdateDebugLevel
) {
  return yield* updateRecord({
    connection,
    operation: 'updateDebugLevel',
    type: 'DebugLevel',
    recordId: debugLevelId,
    fields: debugLevelUpdateFields(connection, payload),
    idSchema: DebugLevelId
  }).pipe(Effect.uninterruptible);
});

export const deleteDebugLevel = Effect.fn('Apex.deleteDebugLevel')(
  (connection: Connection, debugLevelId: DebugLevelId) =>
    deleteRecord({
      connection,
      operation: 'deleteDebugLevel',
      type: 'DebugLevel',
      recordId: debugLevelId,
      idSchema: DebugLevelId
    }).pipe(Effect.uninterruptible)
);

/** Reuses a named level without modifying it; the caller supplies its creation policy. */
export const getOrCreateDebugLevel = Effect.fn('Apex.getOrCreateDebugLevel')(
  (connection: Connection, payload: CreateDebugLevel) =>
    findDebugLevel(connection, payload.DeveloperName).pipe(
      Effect.flatMap(Option.match({ onNone: () => createDebugLevel(connection, payload), onSome: Effect.succeed }))
    )
);

/** Keeps a later expiration, otherwise extends to at least the requested duration from now. */
export const traceFlagExpirationDate = (
  expirationDate?: string,
  duration: Duration.Input = Duration.minutes(30)
): Date => {
  const minimum = DateTime.nowUnsafe().pipe(DateTime.addDuration(duration));
  const existing = isNotUndefined(expirationDate) ? Date.parse(expirationDate) : 0;
  return (existing > DateTime.toEpochMillis(minimum) ? DateTime.makeUnsafe(existing) : minimum).pipe(
    DateTime.toDateUtc
  );
};

export const traceFlagCreateFields = Effect.fn('Apex.traceFlagCreateFields')(function* (
  entityId: TraceFlagEntityId,
  debugLevelId: DebugLevelId,
  duration: Duration.Input,
  logType: TraceFlagLogType
) {
  return {
    TracedEntityId: entityId,
    DebugLevelId: debugLevelId,
    LogType: logType,
    StartDate: DateTime.formatIso(yield* DateTime.now),
    ExpirationDate: traceFlagExpirationDate(undefined, duration).toISOString()
  };
});

export const createTraceFlag = Effect.fn('Apex.createTraceFlag')(function* (
  connection: Connection,
  entityId: TraceFlagEntityId,
  debugLevelId: DebugLevelId,
  duration: Duration.Input = Duration.minutes(30),
  logType: TraceFlagLogType = 'DEVELOPER_LOG'
) {
  // Tooling writes cannot abort; retain admission until the SDK promise settles.
  const record = yield* createRecord({
    connection,
    operation: 'createTraceFlag',
    type: 'TraceFlag',
    fields: yield* traceFlagCreateFields(entityId, debugLevelId, duration, logType),
    idSchema: TraceFlagId
  }).pipe(Effect.uninterruptible);
  return record.id;
});

export type UpdateTraceFlagOptions = {
  readonly debugLevelId?: DebugLevelId;
  readonly expirationDate?: Date;
};

export const traceFlagUpdateFields = Effect.fn('Apex.traceFlagUpdateFields')(function* (
  options?: UpdateTraceFlagOptions
) {
  return {
    StartDate: DateTime.formatIso(yield* DateTime.now),
    ...(isNotUndefined(options?.expirationDate) ? { ExpirationDate: options.expirationDate.toISOString() } : {}),
    ...(isNotUndefined(options?.debugLevelId) ? { DebugLevelId: options.debugLevelId } : {})
  };
});

export const updateTraceFlag = Effect.fn('Apex.updateTraceFlag')(function* (
  connection: Connection,
  traceFlagId: TraceFlagId,
  options?: UpdateTraceFlagOptions
) {
  return yield* updateRecord({
    connection,
    operation: 'updateTraceFlag',
    type: 'TraceFlag',
    recordId: traceFlagId,
    fields: yield* traceFlagUpdateFields(options),
    idSchema: TraceFlagId
  }).pipe(Effect.uninterruptible);
});

export const deleteTraceFlag = Effect.fn('Apex.deleteTraceFlag')((connection: Connection, traceFlagId: TraceFlagId) =>
  deleteRecord({
    connection,
    operation: 'deleteTraceFlag',
    type: 'TraceFlag',
    recordId: traceFlagId,
    idSchema: TraceFlagId
  }).pipe(Effect.uninterruptible)
);

/** Changes the relationship only, without resetting StartDate or changing category levels. */
export const changeTraceFlagDebugLevel = Effect.fn('Apex.changeTraceFlagDebugLevel')(
  (connection: Connection, traceFlagId: TraceFlagId, debugLevelId: DebugLevelId) =>
    updateRecord({
      connection,
      operation: 'changeTraceFlagDebugLevel',
      type: 'TraceFlag',
      recordId: traceFlagId,
      fields: { DebugLevelId: debugLevelId },
      idSchema: TraceFlagId
    }).pipe(Effect.uninterruptible)
);

/** Renews an existing flag in place; CLI keeps this policy even for expired flags. */
export const extendTraceFlag = Effect.fn('Apex.extendTraceFlag')(
  (connection: Connection, traceFlag: TraceFlagForEntity, duration: Duration.Input = Duration.minutes(30)) =>
    updateTraceFlag(connection, traceFlag.Id, {
      expirationDate: traceFlagExpirationDate(traceFlag.ExpirationDate, duration)
    })
);

/** Caller-owned notification runs after each successful write. */
export type EnsureTraceFlagOptions<E = never, R = never> = {
  readonly duration?: Duration.Input;
  readonly logType?: TraceFlagLogType;
  /** Hosts can refresh after each successful write, including writes preceding a later failure. */
  readonly onMutation?: () => Effect.Effect<void, E, R>;
};

/** Reuses active flags and replaces expired flags using the caller's writes. */
export const ensureTraceFlagForExisting = Effect.fn('Apex.ensureTraceFlagForExisting')(function* <E, R>(
  existing: Option.Option<TraceFlagForEntity>,
  debugLevelId: DebugLevelId,
  duration: Duration.Input,
  writes: {
    readonly create: () => Effect.Effect<TraceFlagId, E, R>;
    readonly destroy: (id: TraceFlagId) => Effect.Effect<unknown, E, R>;
    readonly changeDebugLevel: (id: TraceFlagId) => Effect.Effect<unknown, E, R>;
    readonly extend: (id: TraceFlagId, expirationDate: Date) => Effect.Effect<unknown, E, R>;
  }
) {
  if (Option.isNone(existing)) {
    return { created: true, traceFlagId: yield* writes.create() };
  }
  const traceFlag = existing.value;
  if (
    isNotUndefined(traceFlag.ExpirationDate) &&
    Date.parse(traceFlag.ExpirationDate) < (yield* Clock.currentTimeMillis)
  ) {
    yield* writes.destroy(traceFlag.Id);
    return { created: true, traceFlagId: yield* writes.create() };
  }
  const expirationDate = traceFlagExpirationDate(traceFlag.ExpirationDate, duration);
  const expirationChanged = expirationDate.getTime() !== Date.parse(traceFlag.ExpirationDate ?? '');
  const levelChanged = traceFlag.DebugLevelId !== debugLevelId;
  if (levelChanged) yield* writes.changeDebugLevel(traceFlag.Id);
  if (expirationChanged) yield* writes.extend(traceFlag.Id, expirationDate);
  return { created: false, traceFlagId: traceFlag.Id };
});

/** Ensures a flag using the caller-selected level; expired flags are replaced, not renewed. */
export const ensureTraceFlag = Effect.fn('Apex.ensureTraceFlag')(<E = never, R = never>(
  connection: Connection,
  entityId: TraceFlagEntityId,
  debugLevelId: DebugLevelId,
  options: EnsureTraceFlagOptions<E, R> = {}
) => {
  const { duration = Duration.minutes(30), logType = 'DEVELOPER_LOG', onMutation = () => Effect.void } = options;
  return getTraceFlagForEntity(connection, entityId, logType).pipe(
    Effect.flatMap(existing =>
      ensureTraceFlagForExisting(existing, debugLevelId, duration, {
        create: () =>
          createTraceFlag(connection, entityId, debugLevelId, duration, logType).pipe(Effect.tap(onMutation)),
        destroy: id => deleteTraceFlag(connection, id).pipe(Effect.tap(onMutation)),
        changeDebugLevel: id => changeTraceFlagDebugLevel(connection, id, debugLevelId).pipe(Effect.tap(onMutation)),
        extend: (id, expirationDate) => updateTraceFlag(connection, id, { expirationDate }).pipe(Effect.tap(onMutation))
      })
    )
  );
});
