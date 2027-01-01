/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as apex from '@salesforce/apex-node/effect';
import type { Connection } from '@salesforce/core';
import {
  ConnectionService,
  NoTargetOrgConfiguredError,
  QueryService,
  RecordService,
  TargetOrgRef,
  TraceFlagService,
  DebugLevelCreateError,
  DebugLevelDeleteError,
  TraceFlagCreateError,
  TraceFlagNotFoundError,
  TraceFlagUpdateError,
  UserIdNotFoundError,
  DebugLevelItemSchema,
  TraceFlagItemSchema,
  orgIdFromConnection,
  type CreateDebugLevelPayload,
  type DefaultOrgInfo,
  type OrgId,
  type RecordError,
  type TraceFlagItem,
  type TraceFlagLogType,
  type TraceFlagWriteError
} from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Cache from 'effect/Cache';
import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as PubSub from 'effect/PubSub';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';

const REPLAY_DEBUGGER_LEVELS = 'ReplayDebuggerLevels';
const replayDebugLevel = {
  DeveloperName: REPLAY_DEBUGGER_LEVELS,
  MasterLabel: REPLAY_DEBUGGER_LEVELS,
  ApexCode: 'FINEST',
  Visualforce: 'FINER',
  ApexProfiling: 'NONE',
  Callout: 'NONE',
  Database: 'NONE',
  Nba: 'NONE',
  System: 'NONE',
  Validation: 'NONE',
  Wave: 'NONE',
  Workflow: 'NONE'
} satisfies CreateDebugLevelPayload;
const toolingTraceFlag = { sObject: 'TraceFlag', tooling: true };
const toolingDebugLevel = { sObject: 'DebugLevel', tooling: true };
const missingOrg = () => new NoTargetOrgConfiguredError({ message: 'No target org configured' });
const getOrCreateDebugLevelError = (cause: { readonly message: string }) =>
  new DebugLevelCreateError({ message: `Failed to get or create debug level: ${cause.message}`, cause });
const recordWriteErrorTags = ['RecordRequestError', 'RecordRejectedError', 'SchemaError'] as const;
const orgBoundRecordWriteErrorTags = [...recordWriteErrorTags, 'InactiveOrgOperationError'] as const;
const failToCreateTraceFlag = (cause: { readonly message: string }) =>
  Effect.fail(new TraceFlagCreateError({ message: `Failed to create trace flag: ${cause.message}`, cause }));
const failToUpdateTraceFlag = (operation: string) => (cause: { readonly message: string }) =>
  Effect.fail(new TraceFlagUpdateError({ message: `Failed to ${operation}: ${cause.message}`, cause }));
const IdName = Schema.Struct({ Id: Schema.String, Name: Schema.String });
const decodeTraceFlagId = Schema.decodeUnknownEffect(apex.TraceFlagId);
const decodeDebugLevelId = Schema.decodeUnknownEffect(apex.DebugLevelId);
const decodeTraceFlagEntityId = Schema.decodeUnknownEffect(apex.TraceFlagEntityId);
const idList = (ids: readonly string[]) => ids.map(id => `'${id}'`).join(',');
const decodeOrFail =
  <A, I>(schema: Schema.Codec<A, I>, label: string) =>
  (input: unknown) =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError(error => new TraceFlagNotFoundError({ message: `Failed to decode ${label}: ${error.message}` }))
    );

export const TraceFlagServiceLayer = Layer.effect(
  TraceFlagService,
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const query = yield* QueryService;
    const recordService = yield* RecordService;
    const orgRef = yield* TargetOrgRef;
    const captureOrg = Effect.fn('TraceFlagService.captureOrg')(function* () {
      const connection = yield* connections.getConnection();
      const orgId = yield* Option.match(orgIdFromConnection(connection), {
        onNone: () => Effect.fail(missingOrg()),
        onSome: Effect.succeed
      });
      return { connection, orgId };
    });
    const traceFlagsChanged = yield* Effect.acquireRelease(PubSub.sliding<TraceFlagItem[]>(1), PubSub.shutdown);
    const names = yield* Cache.make<string, string>({
      capacity: 1000,
      timeToLive: Duration.infinity,
      lookup: (_: string) => Effect.die('idNameCache.lookup should never be called — use getOption + set')
    });
    yield* Effect.addFinalizer(() => Cache.invalidateAll(names));
    const ready = yield* Deferred.make<void>();
    yield* SubscriptionRef.changes(orgRef).pipe(
      Stream.map(info => info.orgId),
      Stream.changes,
      Stream.runForEach(() => Cache.invalidateAll(names).pipe(Effect.andThen(Deferred.succeed(ready, undefined)))),
      Effect.onExit(exit => Deferred.done(ready, Exit.isSuccess(exit) ? Exit.interrupt() : exit)),
      Effect.forkScoped
    );
    yield* Deferred.await(ready);
    const queryRows = <A, I>(soql: string, schema: Schema.Codec<A, I>, tooling = true) =>
      query.query({ soql, tooling }, schema).pipe(Effect.flatMap(result => Stream.runCollect(result.records)));
    const getTraceFlags = Effect.fn('TraceFlagService.getTraceFlags')(function* () {
      const records = yield* connections.getConnection().pipe(
        Effect.flatMap(apex.getTraceFlags),
        Effect.mapError(error => new TraceFlagNotFoundError({ message: error.message }))
      );
      const entities = Arr.dedupe(records.map(record => record.TracedEntityId).filter(isNotUndefined));
      const misses = yield* Effect.filter(entities, id => Cache.has(names, id).pipe(Effect.map(found => !found)));
      yield* Effect.forEach(
        Object.entries(Arr.groupBy(misses, id => id.slice(0, 3))),
        ([prefix, ids]) =>
          Match.value(prefix).pipe(
            Match.when('005', () =>
              queryRows(`SELECT Id, Name FROM User WHERE Id IN (${idList(ids)})`, Schema.Unknown, false)
            ),
            Match.when('01p', () =>
              queryRows(`SELECT Id, Name FROM ApexClass WHERE Id IN (${idList(ids)})`, Schema.Unknown)
            ),
            Match.when('01q', () =>
              queryRows(`SELECT Id, Name FROM ApexTrigger WHERE Id IN (${idList(ids)})`, Schema.Unknown)
            ),
            Match.orElse(() => Effect.succeed([])),
            Effect.flatMap(rows =>
              Effect.forEach(
                rows,
                row =>
                  Schema.decodeUnknownEffect(IdName)(row).pipe(
                    Effect.tapError(error =>
                      Effect.logWarning('traceFlagService: skipping undecodable query result', error)
                    ),
                    Effect.flatMap(value => Cache.set(names, value.Id, value.Name)),
                    Effect.catchTag('SchemaError', () => Effect.void)
                  ),
                { discard: true }
              )
            )
          ),
        { discard: true }
      );
      return yield* Effect.forEach(
        records,
        record =>
          (record.TracedEntityId
            ? Cache.getOption(names, record.TracedEntityId).pipe(
                Effect.map(name => ({ ...record, TracedEntityName: Option.getOrUndefined(name) }))
              )
            : Effect.succeed(record)
          ).pipe(Effect.flatMap(decodeOrFail(TraceFlagItemSchema, 'trace flag records'))),
        { concurrency: 'unbounded' }
      );
    });
    // Mutation success never depended on this follow-up read. Preserve publishing [] after a typed read failure.
    const refreshFlags = () =>
      getTraceFlags().pipe(
        Effect.result,
        Effect.flatMap(result =>
          PubSub.publish(
            traceFlagsChanged,
            Result.getOrElse(result, () => [])
          )
        ),
        Effect.asVoid
      );
    const getTraceFlagForUser = Effect.fn('TraceFlagService.getTraceFlagForUser')(function* (
      userId: string,
      logType: TraceFlagLogType = 'DEVELOPER_LOG',
      orgId?: OrgId
    ) {
      const record = yield* (orgId ? connections.getConnectionForOrg(orgId) : connections.getConnection()).pipe(
        Effect.flatMap(connection =>
          decodeTraceFlagEntityId(userId).pipe(
            Effect.flatMap(id => apex.getTraceFlagForEntity(connection, id, logType))
          )
        ),
        Effect.mapError(error => new TraceFlagNotFoundError({ message: error.message }))
      );
      return yield* Option.match(record, {
        onNone: () => Effect.succeed(Option.none<TraceFlagItem>()),
        onSome: row =>
          decodeOrFail(TraceFlagItemSchema, 'trace flag')({ ...row, LogType: logType }).pipe(Effect.map(Option.some))
      });
    });
    const createDebugLevelRecord = (connection: Connection, orgId: OrgId, payload: CreateDebugLevelPayload) =>
      recordService
        .create({ ...toolingDebugLevel, orgId, fields: apex.debugLevelCreateFields(connection, payload) })
        .pipe(Effect.flatMap(({ id }) => decodeDebugLevelId(id)));
    const createDebugLevel = Effect.fn('TraceFlagService.createDebugLevel')(function* (
      payload: CreateDebugLevelPayload
    ) {
      const { connection, orgId } = yield* captureOrg();
      return yield* createDebugLevelRecord(connection, orgId, payload).pipe(
        Effect.catchTag(orgBoundRecordWriteErrorTags, cause =>
          Effect.fail(new DebugLevelCreateError({ message: `Failed to create debug level: ${cause.message}`, cause }))
        )
      );
    });
    const getOrCreateReplayDebugLevel = (connection: Connection, orgId: OrgId) =>
      apex.findDebugLevel(connection, REPLAY_DEBUGGER_LEVELS).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => createDebugLevelRecord(connection, orgId, replayDebugLevel),
            onSome: Effect.succeed
          })
        )
      );
    const getOrCreateDebugLevel = Effect.fn('TraceFlagService.getOrCreateDebugLevel')(() =>
      captureOrg().pipe(
        Effect.flatMap(({ connection, orgId }) => getOrCreateReplayDebugLevel(connection, orgId)),
        Effect.mapError(getOrCreateDebugLevelError)
      )
    );
    const createTraceFlagRecord = (
      userId: typeof apex.TraceFlagEntityId.Type,
      debugLevelId: typeof apex.DebugLevelId.Type,
      duration: Duration.Input,
      logType: TraceFlagLogType,
      orgId?: OrgId
    ) =>
      apex.traceFlagCreateFields(userId, debugLevelId, duration, logType).pipe(
        Effect.flatMap(fields => recordService.create({ ...toolingTraceFlag, orgId, fields })),
        Effect.flatMap(({ id }) => decodeTraceFlagId(id))
      );
    const updateTraceFlagRecord = (recordId: typeof apex.TraceFlagId.Type, orgId: OrgId, expirationDate?: Date) =>
      apex
        .traceFlagUpdateFields({ expirationDate })
        .pipe(Effect.flatMap(fields => recordService.update({ ...toolingTraceFlag, orgId, recordId, fields })));
    const deleteTraceFlagRecord = (recordId: typeof apex.TraceFlagId.Type, orgId?: OrgId) =>
      recordService.destroy({ ...toolingTraceFlag, orgId, recordId });
    const changeTraceFlagDebugLevelRecord = (
      recordId: typeof apex.TraceFlagId.Type,
      debugLevelId: typeof apex.DebugLevelId.Type,
      orgId?: OrgId
    ) => recordService.update({ ...toolingTraceFlag, orgId, recordId, fields: { DebugLevelId: debugLevelId } });
    const createTraceFlag = Effect.fn('TraceFlagService.createTraceFlag')(function* (
      userId: string,
      debugLevelId: string,
      duration: Duration.Input = Duration.minutes(30),
      logType: TraceFlagLogType = 'DEVELOPER_LOG'
    ) {
      const traceFlagId = yield* Effect.all({
        userId: decodeTraceFlagEntityId(userId),
        debugLevelId: decodeDebugLevelId(debugLevelId)
      }).pipe(
        Effect.flatMap(ids => createTraceFlagRecord(ids.userId, ids.debugLevelId, duration, logType)),
        Effect.catchTag(orgBoundRecordWriteErrorTags, failToCreateTraceFlag)
      );
      yield* refreshFlags();
      return traceFlagId;
    });
    const updateTraceFlag = Effect.fn('TraceFlagService.updateTraceFlag')(function* (
      id: string,
      options?: { readonly debugLevelId?: string; readonly expirationDate?: Date }
    ) {
      const { orgId } = yield* captureOrg();
      const debugLevelId = options?.debugLevelId;
      if (debugLevelId)
        yield* decodeDebugLevelId(debugLevelId).pipe(
          Effect.flatMap(recordId =>
            recordService.update({
              ...toolingDebugLevel,
              orgId,
              recordId,
              fields: { ApexCode: 'FINEST', Visualforce: 'FINER' }
            })
          ),
          Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('update debug level'))
        );
      yield* decodeTraceFlagId(id).pipe(
        Effect.flatMap(recordId => updateTraceFlagRecord(recordId, orgId, options?.expirationDate)),
        Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('update trace flag'))
      );
      yield* refreshFlags();
    });
    const deleteTraceFlag = Effect.fn('TraceFlagService.deleteTraceFlag')(function* (id: string, orgId?: OrgId) {
      yield* decodeTraceFlagId(id).pipe(
        Effect.flatMap(recordId => deleteTraceFlagRecord(recordId, orgId)),
        Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('delete trace flag'))
      );
      yield* refreshFlags();
    });
    const changeTraceFlagDebugLevel = Effect.fn('TraceFlagService.changeTraceFlagDebugLevel')(function* (
      id: string,
      debugLevelId: string
    ) {
      yield* Effect.all({
        recordId: decodeTraceFlagId(id),
        levelId: decodeDebugLevelId(debugLevelId)
      }).pipe(
        Effect.flatMap(({ recordId, levelId }) => changeTraceFlagDebugLevelRecord(recordId, levelId)),
        Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('change trace flag debug level'))
      );
      yield* refreshFlags();
    });
    const userIdFrom = ({ userId }: DefaultOrgInfo) =>
      userId
        ? Effect.succeed(userId)
        : Effect.fail(new UserIdNotFoundError({ message: 'Could not determine user ID for trace flag' }));
    const getUserId = Effect.fn('TraceFlagService.getUserId')(() =>
      SubscriptionRef.get(orgRef).pipe(Effect.flatMap(userIdFrom))
    );
    return TraceFlagService.of({
      getTraceFlags,
      getTraceFlagForUser,
      createTraceFlag,
      updateTraceFlag,
      deleteTraceFlag,
      changeTraceFlagDebugLevel,
      getOrCreateDebugLevel,
      createDebugLevel,
      getUserId,
      traceFlagsChanged,
      getDebugLevels: Effect.fn('TraceFlagService.getDebugLevels')(() =>
        connections.getConnection().pipe(
          Effect.flatMap(apex.getDebugLevels),
          Effect.mapError(error => new TraceFlagNotFoundError({ message: error.message })),
          Effect.flatMap(rows =>
            Effect.forEach(rows, decodeOrFail(DebugLevelItemSchema, 'debug level records'), {
              concurrency: 'unbounded'
            })
          )
        )
      ),
      deleteDebugLevel: Effect.fn('TraceFlagService.deleteDebugLevel')(function* (id: string) {
        yield* decodeDebugLevelId(id).pipe(
          Effect.flatMap(recordId => recordService.destroy({ ...toolingDebugLevel, recordId })),
          Effect.catchTag(recordWriteErrorTags, cause =>
            Effect.fail(new DebugLevelDeleteError({ message: `Failed to delete debug level: ${cause.message}`, cause }))
          )
        );
        yield* refreshFlags();
      }),
      updateDebugLevel: Effect.fn('TraceFlagService.updateDebugLevel')(function* (
        id: string,
        payload: Partial<CreateDebugLevelPayload>
      ) {
        const { connection, orgId } = yield* captureOrg();
        yield* decodeDebugLevelId(id).pipe(
          Effect.flatMap(recordId =>
            recordService.update({
              ...toolingDebugLevel,
              orgId,
              recordId,
              fields: apex.debugLevelUpdateFields(connection, payload)
            })
          ),
          Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('update debug level'))
        );
      }),
      ensureTraceFlag: Effect.fn('TraceFlagService.ensureTraceFlag')(function* (
        userId: string,
        duration: Duration.Input = Duration.minutes(30),
        logType: TraceFlagLogType = 'DEVELOPER_LOG',
        existingDebugLevelId?: string
      ) {
        const { connection, orgId } = yield* isNotUndefined(existingDebugLevelId)
          ? captureOrg()
          : captureOrg().pipe(Effect.mapError(getOrCreateDebugLevelError));
        const debugLevelId =
          existingDebugLevelId ??
          (yield* getOrCreateReplayDebugLevel(connection, orgId).pipe(Effect.mapError(getOrCreateDebugLevelError)));
        const ids = yield* Effect.all({
          userId: decodeOrFail(apex.TraceFlagEntityId, 'traced entity ID')(userId),
          debugLevelId: decodeOrFail(apex.DebugLevelId, 'debug level ID')(debugLevelId)
        });
        const existing = yield* apex
          .getTraceFlagForEntity(connection, ids.userId, logType)
          .pipe(Effect.mapError(error => new TraceFlagNotFoundError({ message: error.message })));
        const refreshAfterEnsureUpdate = <A>(write: Effect.Effect<A, RecordError<OrgId>>) =>
          write.pipe(
            Effect.catchTag(orgBoundRecordWriteErrorTags, failToUpdateTraceFlag('ensure trace flag')),
            Effect.tap(refreshFlags)
          );
        return yield* apex.ensureTraceFlagForExisting<TraceFlagWriteError, never>(
          existing,
          ids.debugLevelId,
          duration,
          {
            create: () =>
              createTraceFlagRecord(ids.userId, ids.debugLevelId, duration, logType, orgId).pipe(
                Effect.catchTag(orgBoundRecordWriteErrorTags, failToCreateTraceFlag),
                Effect.tap(refreshFlags)
              ),
            destroy: recordId => deleteTraceFlagRecord(recordId, orgId).pipe(refreshAfterEnsureUpdate),
            changeDebugLevel: recordId =>
              changeTraceFlagDebugLevelRecord(recordId, ids.debugLevelId, orgId).pipe(refreshAfterEnsureUpdate),
            extend: (recordId, expirationDate) =>
              updateTraceFlagRecord(recordId, orgId, expirationDate).pipe(refreshAfterEnsureUpdate)
          }
        );
      }),
      cleanupExpired: Effect.fn('TraceFlagService.cleanupExpired')(function* () {
        const org = yield* SubscriptionRef.get(orgRef);
        const userId = yield* userIdFrom(org);
        if (!org.orgId) return yield* missingOrg();
        const flag = yield* getTraceFlagForUser(userId, 'DEVELOPER_LOG', org.orgId);
        const now = yield* Clock.currentTimeMillis;
        if (Option.isNone(flag) || flag.value.expirationDate.getTime() >= now) return false;
        yield* deleteTraceFlag(flag.value.id, org.orgId);
        return true;
      })
    });
  })
);
