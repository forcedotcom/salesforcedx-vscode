/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import type { Connection } from '@salesforce/core';
import {
  ConnectionService,
  DebugLevelItemSchema,
  InactiveOrgOperationError,
  OrgId,
  TargetOrgRef,
  TraceFlagItemSchema,
  TraceFlagItemStruct,
  TraceFlagService,
  type DefaultOrgInfo,
  type QueryOptions
} from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import { setImmediate } from 'node:timers/promises';
import { test } from 'vitest';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { RecordServiceLayer } from '../../../src/core/recordService.js';
import { TraceFlagServiceLayer } from '../../../src/core/traceFlagService.js';

const NOW = Date.parse('2026-11-02T00:00:00.000Z');
const orgId = OrgId.make('00D000000000001');
const otherOrgId = OrgId.make('00D000000000002');
const row = (id = '7tf000000000001', entity: string | null = '005000000000001') => ({
  Id: id,
  LogType: 'DEVELOPER_LOG',
  StartDate: '2026-11-02T00:00:00.000Z',
  ExpirationDate: '2030-01-01T00:00:00.000Z',
  DebugLevelId: '7dl000000000001',
  TracedEntityId: entity
});
const decodeFlag = Schema.decodeUnknownSync(TraceFlagItemSchema);
const requestPost = vi.fn<(path: string, fields: unknown) => Promise<unknown>>();
const requestPatch = vi.fn<(path: string, fields: unknown) => Promise<unknown>>();
const requestDelete = vi.fn<(path: string) => Promise<unknown>>();
const traceFlagPath = '/tooling/sobjects/TraceFlag';
const debugLevelPath = '/tooling/sobjects/DebugLevel';
const toolingQuery = vi.fn<(soql: string) => Promise<unknown>>();
const toolingQueryMore = vi.fn<(url: string) => Promise<unknown>>();
const request = vi.fn<(path: string) => Promise<unknown>>();
const connectionFor = (currentOrgId: DefaultOrgInfo['orgId'], patch = requestPatch) =>
  ({
    getAuthInfoFields: () => ({ orgId: currentOrgId }),
    getApiVersion: () => '64.0',
    getUsername: () => undefined,
    request,
    requestPost,
    requestPatch: patch,
    requestDelete,
    tooling: { query: toolingQuery, queryMore: toolingQueryMore }
  }) as unknown as Connection;
const defaultConnection = vi.fn(connectionFor);
let rows: unknown[];
let nameRows: unknown[];
let debugRows: unknown[];
let queryFailure: Error | undefined;
const queries: QueryOptions[] = [];
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  rows = [];
  nameRows = [];
  debugRows = [];
  queryFailure = undefined;
  queries.splice(0);
  defaultConnection.mockImplementation(connectionFor);
  toolingQuery.mockImplementation(async soql => {
    queries.push({ soql, tooling: true });
    if (queryFailure) throw queryFailure;
    const records = soql.includes('FROM TraceFlag') ? rows : soql.includes('FROM DebugLevel') ? debugRows : nameRows;
    return { totalSize: records.length, records, done: true };
  });
  request.mockImplementation(async path => {
    queries.push({ soql: decodeURIComponent(path.slice('/query?q='.length)), tooling: false });
    if (queryFailure) throw queryFailure;
    return { totalSize: nameRows.length, records: nameRows, done: true };
  });
  requestPost.mockImplementation(async path => ({
    success: true,
    id: path === traceFlagPath ? '7tf000000000002' : '7dl000000000002',
    errors: []
  }));
  requestPatch.mockResolvedValue(undefined);
  requestDelete.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());
const graph = TraceFlagServiceLayer.pipe(
  Layer.provide(RecordServiceLayer),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.unwrap(
        Effect.gen(function* () {
          const ref = yield* TargetOrgRef;
          return Layer.mock(ConnectionService, {
            getConnection: () => SubscriptionRef.get(ref).pipe(Effect.map(org => defaultConnection(org.orgId))),
            getConnectionForOrg: expectedOrgId =>
              SubscriptionRef.get(ref).pipe(
                Effect.filterOrFail(
                  org => org.orgId === expectedOrgId,
                  org =>
                    new InactiveOrgOperationError({
                      expectedOrgId,
                      observedOrgId: org.orgId,
                      message: 'Target org changed'
                    })
                ),
                Effect.map(org => connectionFor(org.orgId))
              )
          });
        })
      ),
      Layer.succeed(ConnectionHost, {
        globalState: {
          get: () => undefined,
          keys: () => [],
          update: () => Promise.resolve(),
          setKeysForSync: () => undefined
        },
        messages: {
          expired: 'expired',
          expiredDetail: 'expired',
          login: 'login',
          refreshFailed: 'refresh failed',
          orgChanged: () => 'Target org changed'
        }
      })
    ).pipe(
      Layer.provideMerge(
        Layer.effect(
          TargetOrgRef,
          Effect.acquireRelease(SubscriptionRef.make<DefaultOrgInfo>({ orgId, userId: '005000000000001' }), ref =>
            PubSub.shutdown(ref.pubsub)
          )
        )
      )
    )
  ),
  Layer.provide(Layer.effectDiscard(TestClock.setTime(NOW)))
);

const makeSwitchTargetOrg = Effect.gen(function* () {
  const ref = yield* TargetOrgRef;
  const context = yield* Effect.context();
  return () => SubscriptionRef.set(ref, { orgId: otherOrgId }).pipe(Effect.runPromiseWith(context));
});

test.each([null, undefined, '', '   '])('preserves missing/blank start dates and orphaned relationships: %s', start => {
  const result = decodeFlag({ ...row(), StartDate: start, DebugLevelId: null, DebugLevel: null, TracedEntityId: null });
  expect(result).toMatchObject({
    id: row().Id,
    logType: 'DEVELOPER_LOG',
    isActive: true,
    expirationDate: new Date('2030-01-01T00:00:00.000Z')
  });
  expect(result.startDate).toBeUndefined();
  expect(result.debugLevelId).toBeUndefined();
  expect(result.debugLevelName).toBeUndefined();
});
test('round-trips dates, debug-level relationships and entity names without accepting invalid dates', () => {
  const value = { ...row(), DebugLevel: { DeveloperName: 'ReplayDebuggerLevels' }, TracedEntityName: 'Alice' };
  const decoded = decodeFlag(value);
  expect(decoded.startDate).toEqual(new Date(value.StartDate));
  expect(Schema.encodeSync(TraceFlagItemSchema)(decoded)).toMatchObject(value);
  expect(() => decodeFlag({ ...row(), ExpirationDate: 'invalid' })).toThrow();
  expect(() => decodeFlag({ ...row(), StartDate: 'invalid' })).toThrow();
  expect(() => decodeFlag({ ...row(), LogType: 'INVALID' })).toThrow();
});

test('preserves the separately exported JSON client-item date codec', () => {
  const wire = {
    id: '7tf1',
    logType: 'DEVELOPER_LOG',
    startDate: new Date(NOW).toISOString(),
    expirationDate: '2030-01-01T00:00:00.000Z',
    isActive: true
  };
  const codec = Schema.fromJsonString(TraceFlagItemStruct);
  const value = Schema.decodeUnknownSync(codec)(JSON.stringify(wire));
  expect(value.startDate).toEqual(new Date(NOW));
  expect(value.expirationDate).toEqual(new Date(wire.expirationDate));
  expect(JSON.parse(Schema.encodeSync(codec)(value))).toEqual(wire);
});
test('defaults null/missing categories to NONE and exposes camel-case DebugLevel fields', () => {
  const decoded = Schema.decodeUnknownSync(DebugLevelItemSchema)({
    Id: '7dl000000000001',
    DeveloperName: 'Custom',
    MasterLabel: 'Custom label',
    Language: null,
    ApexCode: 'FINEST',
    Visualforce: null
  });
  expect(decoded).toEqual({
    id: '7dl000000000001',
    developerName: 'Custom',
    masterLabel: 'Custom label',
    language: null,
    apexCode: 'FINEST',
    visualforce: 'NONE',
    apexProfiling: 'NONE',
    callout: 'NONE',
    database: 'NONE',
    nba: 'NONE',
    system: 'NONE',
    validation: 'NONE',
    wave: 'NONE',
    workflow: 'NONE'
  });
  expect(() =>
    Schema.decodeUnknownSync(DebugLevelItemSchema)({
      Id: 'x',
      DeveloperName: 'x',
      MasterLabel: 'x',
      Language: null,
      ApexCode: 'INVALID'
    })
  ).toThrow();
});
it.effect('invalidates names for org-ID changes, not alias-only changes, and closes owned state', ({ expect }) =>
  Effect.gen(function* () {
    const traceFlagsChanged = yield* Effect.gen(function* () {
      rows = [row()];
      nameRows = [{ Id: '005000000000001', Name: 'Alice' }];
      const service = yield* TraceFlagService;
      const ref = yield* TargetOrgRef;
      yield* service.getTraceFlags();
      yield* SubscriptionRef.set(ref, { orgId, userId: '005000000000001', alias: 'new alias' });
      yield* Effect.promise(() => setImmediate());
      yield* service.getTraceFlags();
      expect(queries.filter(value => value.soql.includes('FROM User'))).toHaveLength(1);
      // Changing to a canonical org identity must invalidate the warmed cache.
      yield* SubscriptionRef.set(ref, {
        orgId: otherOrgId,
        userId: '005000000000001'
      });
      yield* Effect.promise(() => setImmediate());
      yield* service.getTraceFlags();
      expect(queries.filter(value => value.soql.includes('FROM User'))).toHaveLength(2);
      return service.traceFlagsChanged;
    }).pipe(Effect.provide(graph));
    expect(yield* PubSub.isShutdown(traceFlagsChanged)).toBe(true);
  })
);

it.layer(graph, { buildPerTest: true })(effectTest => {
  effectTest.effect('batches entity names by prefix, keeps warm hits, and does not cache misses', ({ expect }) =>
    Effect.gen(function* () {
      rows = [
        row(),
        row('7tf000000000002', '01p000000000001'),
        row('7tf000000000003', '005000000000002'),
        row('7tf000000000004', '999000000000001')
      ];
      nameRows = [
        { Id: '005000000000001', Name: 'Alice' },
        { Id: '01p000000000001', Name: 'ClassOne' }
      ];
      const service = yield* TraceFlagService;
      expect((yield* service.getTraceFlags()).map(value => value.tracedEntityName)).toEqual([
        'Alice',
        'ClassOne',
        undefined,
        undefined
      ]);
      yield* service.getTraceFlags();
      expect(queries.filter(value => value.soql.includes('FROM User')).map(value => value.soql)).toEqual([
        "SELECT Id, Name FROM User WHERE Id IN ('005000000000001','005000000000002')",
        "SELECT Id, Name FROM User WHERE Id IN ('005000000000002')"
      ]);
      expect(queries.filter(value => value.soql.includes('FROM ApexClass'))).toHaveLength(1);
      expect(queries.filter(value => value.soql.includes('999000000000001'))).toHaveLength(0);
      expect(queries.find(value => value.soql.includes('FROM User'))?.tooling).toBe(false);
    })
  );
  effectTest.effect('uses the latest user ID and returns a typed missing-user error', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* TraceFlagService;
      const ref = yield* TargetOrgRef;
      expect(yield* service.getUserId()).toBe('005000000000001');
      yield* SubscriptionRef.set(ref, {});
      expect(yield* service.getUserId().pipe(Effect.flip)).toMatchObject({ _tag: 'UserIdNotFoundError' });
    })
  );
  effectTest.effect('lists debug levels and finds the newest user/log-type trace flag', ({ expect }) =>
    Effect.gen(function* () {
      rows = [row()];
      debugRows = [{ Id: '7dl000000000001', DeveloperName: 'Level', MasterLabel: 'Label', Language: null }];
      const service = yield* TraceFlagService;
      expect((yield* service.getDebugLevels())[0]?.developerName).toBe('Level');
      expect(Option.isSome(yield* service.getTraceFlagForUser('005000000000001', 'USER_DEBUG'))).toBe(true);
      expect(queries.at(-1)?.soql).toContain(
        "WHERE LogType='USER_DEBUG' AND TracedEntityId='005000000000001' ORDER BY ExpirationDate DESC LIMIT 1"
      );
      rows = [];
      expect(Option.isNone(yield* service.getTraceFlagForUser('005000000000001'))).toBe(true);
    })
  );
  effectTest.effect('creates replay debug levels on demand and reuses a returned ID', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* TraceFlagService;
      expect(yield* service.getOrCreateDebugLevel()).toBe('7dl000000000002');
      expect(requestPost).toHaveBeenCalledWith(
        debugLevelPath,
        expect.objectContaining({
          DeveloperName: 'ReplayDebuggerLevels',
          MasterLabel: 'ReplayDebuggerLevels',
          ApexCode: 'FINEST',
          Visualforce: 'FINER',
          ApexProfiling: 'NONE'
        })
      );
      debugRows = [{ Id: '7dl000000000001' }];
      expect(yield* service.getOrCreateDebugLevel()).toBe('7dl000000000001');
      expect(requestPost).toHaveBeenCalledTimes(1);
    })
  );
  effectTest.effect('preserves create duration/log type and updates DebugLevel before TraceFlag', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* TraceFlagService;
      expect(
        yield* service.createTraceFlag('01p000000000001', '7dl000000000001', Duration.hours(1), 'CLASS_TRACING')
      ).toBe('7tf000000000002');
      expect(requestPost).toHaveBeenCalledWith(traceFlagPath, {
        TracedEntityId: '01p000000000001',
        DebugLevelId: '7dl000000000001',
        LogType: 'CLASS_TRACING',
        StartDate: new Date(NOW).toISOString(),
        ExpirationDate: new Date(NOW + 3_600_000).toISOString()
      });
      yield* service.updateTraceFlag('7tf000000000001', {
        debugLevelId: '7dl000000000001',
        expirationDate: new Date(NOW + 1000)
      });
      expect(requestPatch.mock.calls).toEqual([
        [`${debugLevelPath}/7dl000000000001`, { ApexCode: 'FINEST', Visualforce: 'FINER' }],
        [
          `${traceFlagPath}/7tf000000000001`,
          {
            StartDate: new Date(NOW).toISOString(),
            ExpirationDate: new Date(NOW + 1000).toISOString()
          }
        ]
      ]);
    })
  );
  effectTest.effect.each(['none', 'expired', 'valid', 'extend', 'change-level'] as const)(
    'ensures a %s trace flag without unnecessary mutations',
    (state, { expect }) =>
      Effect.gen(function* () {
        rows =
          state === 'none'
            ? []
            : [
                {
                  ...row(),
                  ExpirationDate: new Date(
                    state === 'expired' ? NOW - 1 : state === 'extend' ? NOW + 1 : NOW + 3_600_000
                  ).toISOString(),
                  DebugLevelId: state === 'change-level' ? '7dl000000000002' : '7dl000000000001'
                }
              ];
        const service = yield* TraceFlagService;
        const result = yield* service.ensureTraceFlag(
          '005000000000001',
          Duration.minutes(30),
          'DEVELOPER_LOG',
          '7dl000000000001'
        );
        expect(result).toEqual({
          created: state === 'none' || state === 'expired',
          traceFlagId: state === 'none' || state === 'expired' ? '7tf000000000002' : row().Id
        });
        expect(requestPost).toHaveBeenCalledTimes(state === 'none' || state === 'expired' ? 1 : 0);
        expect(requestDelete).toHaveBeenCalledTimes(state === 'expired' ? 1 : 0);
        expect(requestPatch).toHaveBeenCalledTimes(state === 'extend' || state === 'change-level' ? 1 : 0);
        if (state === 'none' || state === 'expired')
          expect(requestPost).toHaveBeenCalledWith(
            traceFlagPath,
            expect.objectContaining({
              TracedEntityId: '005000000000001',
              DebugLevelId: '7dl000000000001',
              LogType: 'DEVELOPER_LOG',
              ExpirationDate: new Date(NOW + 1_800_000).toISOString()
            })
          );
        if (state === 'expired') expect(requestDelete).toHaveBeenCalledWith(`${traceFlagPath}/${row().Id}`);
        if (state === 'extend')
          expect(requestPatch).toHaveBeenCalledWith(`${traceFlagPath}/${row().Id}`, {
            StartDate: new Date(NOW).toISOString(),
            ExpirationDate: new Date(NOW + 1_800_000).toISOString()
          });
        if (state === 'change-level')
          expect(requestPatch).toHaveBeenCalledWith(`${traceFlagPath}/${row().Id}`, {
            DebugLevelId: '7dl000000000001'
          });
      })
  );
  effectTest.effect(
    'keeps successful writes successful when optional refresh fails, but preserves write errors',
    ({ expect }) =>
      Effect.gen(function* () {
        queryFailure = new Error('query unavailable');
        const service = yield* TraceFlagService;
        yield* service.deleteTraceFlag('7tf000000000001');
        const cause = new Error('delete failed');
        requestDelete.mockRejectedValueOnce(cause);
        expect(yield* service.deleteTraceFlag('7tf000000000001').pipe(Effect.flip)).toMatchObject({
          _tag: 'TraceFlagUpdateError',
          message: 'Failed to delete trace flag: delete failed',
          cause: { _tag: 'RecordRequestError', cause }
        });
        requestPost.mockResolvedValueOnce({ success: false, errors: [{ message: 'create rejected' }] });
        expect(yield* service.createTraceFlag('005000000000001', '7dl000000000001').pipe(Effect.flip)).toMatchObject({
          _tag: 'TraceFlagCreateError',
          message: 'Failed to create trace flag: create rejected',
          cause: { _tag: 'RecordRejectedError' }
        });
      })
  );

  effectTest.effect(
    'publishes refreshed flags, publishes [] for typed read failures, and propagates defects without publishing',
    ({ expect }) =>
      Effect.gen(function* () {
        const service = yield* TraceFlagService;
        const defect = new Error('query defect');
        const subscription = yield* PubSub.subscribe(service.traceFlagsChanged);
        rows = [row('7tf000000000001', null)];
        yield* service.deleteDebugLevel('7dl000000000001');
        expect((yield* PubSub.take(subscription)).map(flag => flag.id)).toEqual(['7tf000000000001']);
        queryFailure = new Error('optional refresh failed');
        yield* service.deleteTraceFlag('7tf000000000001');
        expect(yield* PubSub.take(subscription)).toEqual([]);
        queryFailure = undefined;
        nameRows = [
          {
            get Id() {
              throw defect;
            },
            Name: 'Alice'
          }
        ];
        rows = [row()];
        const exit = yield* service.deleteTraceFlag('7tf000000000001').pipe(Effect.exit);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit))
          expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
        expect(yield* PubSub.takeUpTo(subscription, 1)).toEqual([]);
      })
  );

  effectTest.effect('retains typed wire/date failures and shared SDK error details', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* TraceFlagService;
      rows = [{ ...row(), Id: 1 }];
      expect(yield* service.getTraceFlags().pipe(Effect.flip)).toMatchObject({
        _tag: 'TraceFlagNotFoundError',
        message: 'Invalid query response'
      });
      rows = [{ ...row(), TracedEntityId: null, ExpirationDate: 'invalid date' }];
      expect(yield* service.getTraceFlags().pipe(Effect.flip)).toMatchObject({
        _tag: 'TraceFlagNotFoundError'
      });
      const cause = { code: 'DENIED' };
      requestPost.mockRejectedValueOnce(cause);
      const failure = yield* service.createTraceFlag('005000000000001', '7dl000000000001').pipe(Effect.flip);
      expect(failure).toMatchObject({
        _tag: 'TraceFlagCreateError',
        message: 'Failed to create trace flag: [object Object]'
      });
      if (failure._tag === 'TraceFlagCreateError')
        expect(failure.cause).toMatchObject({ _tag: 'RecordRequestError', cause });
    })
  );

  effectTest.effect('sets TraceFlag StartDate after updating the DebugLevel', ({ expect }) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<unknown>();
      requestPatch.mockImplementationOnce(() => {
        started.resolve();
        return release.promise;
      });
      const service = yield* TraceFlagService;
      const updating = yield* service
        .updateTraceFlag('7tf000000000001', { debugLevelId: '7dl000000000001' })
        .pipe(Effect.forkScoped);
      yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve(undefined)));
      yield* Effect.promise(() => started.promise);
      yield* TestClock.adjust(Duration.seconds(10));
      release.resolve(undefined);
      yield* Fiber.join(updating);
      expect(requestPatch.mock.calls[1]).toEqual([
        `${traceFlagPath}/7tf000000000001`,
        { StartDate: new Date(NOW + 10_000).toISOString() }
      ]);
    })
  );

  effectTest.effect.each([
    { entityId: '005000000000001', logType: 'DEVELOPER_LOG' },
    { entityId: '005000000000001', logType: 'USER_DEBUG' },
    { entityId: '01p000000000001', logType: 'CLASS_TRACING' },
    { entityId: '01q000000000001', logType: 'CLASS_TRACING' }
  ] as const)('creates and finds a $logType flag for $entityId', ({ entityId, logType }, { expect }) =>
    Effect.gen(function* () {
      rows = [row()];
      const service = yield* TraceFlagService;
      expect(yield* service.createTraceFlag(entityId, '7dl000000000001', Duration.minutes(15), logType)).toBe(
        '7tf000000000002'
      );
      expect(Option.getOrUndefined(yield* service.getTraceFlagForUser(entityId, logType))).toMatchObject({
        id: row().Id,
        logType
      });
      expect(requestPost).toHaveBeenCalledWith(
        traceFlagPath,
        expect.objectContaining({
          TracedEntityId: entityId,
          LogType: logType,
          ExpirationDate: new Date(NOW + 900_000).toISOString()
        })
      );
      expect(toolingQuery).toHaveBeenCalledWith(
        expect.stringContaining(
          `LogType='${logType}' AND TracedEntityId='${entityId}' ORDER BY ExpirationDate DESC LIMIT 1`
        )
      );
    })
  );

  effectTest.effect('follows Tooling continuation URLs and retains all DebugLevel categories', ({ expect }) =>
    Effect.gen(function* () {
      const categories = {
        ApexCode: 'FINEST',
        ApexProfiling: 'FINE',
        Callout: 'DEBUG',
        Database: 'INFO',
        Nba: 'WARN',
        System: 'ERROR',
        Validation: 'FINER',
        Visualforce: 'FINER',
        Wave: 'NONE',
        Workflow: 'FINEST'
      } as const;
      const payload = { DeveloperName: 'Custom', MasterLabel: 'Custom label', ...categories };
      const record = { ...payload, Id: '7dl000000000001', Language: null };
      toolingQuery.mockResolvedValueOnce({
        totalSize: 2,
        done: false,
        nextRecordsUrl: '/debug-levels/next',
        records: [record]
      });
      toolingQueryMore.mockResolvedValueOnce({
        totalSize: 2,
        done: true,
        records: [{ ...record, Id: '7dl000000000002' }]
      });
      const service = yield* TraceFlagService;
      yield* service.createDebugLevel(payload);
      const levels = yield* service.getDebugLevels();
      expect(requestPost).toHaveBeenCalledWith(debugLevelPath, payload);
      expect(toolingQueryMore).toHaveBeenCalledWith('/debug-levels/next');
      expect(levels).toHaveLength(2);
      expect(levels[0]).toEqual({
        id: record.Id,
        developerName: payload.DeveloperName,
        masterLabel: payload.MasterLabel,
        language: null,
        apexCode: 'FINEST',
        apexProfiling: 'FINE',
        callout: 'DEBUG',
        database: 'INFO',
        nba: 'WARN',
        system: 'ERROR',
        validation: 'FINER',
        visualforce: 'FINER',
        wave: 'NONE',
        workflow: 'FINEST'
      });
    })
  );

  effectTest.effect.each(
    (
      [
        { operation: 'createDebugLevel', tag: 'DebugLevelCreateError' },
        { operation: 'deleteDebugLevel', tag: 'DebugLevelDeleteError' },
        { operation: 'updateDebugLevel', tag: 'TraceFlagUpdateError' },
        { operation: 'createTraceFlag', tag: 'TraceFlagCreateError' },
        { operation: 'updateTraceFlag', tag: 'TraceFlagUpdateError' },
        { operation: 'deleteTraceFlag', tag: 'TraceFlagUpdateError' },
        { operation: 'changeTraceFlagDebugLevel', tag: 'TraceFlagUpdateError' }
      ] as const
    ).flatMap(testCase =>
      (['rejection', 'unsuccessful', 'malformed'] as const).map(failure => ({ ...testCase, failure }))
    )
  )('maps $operation $failure writes to $tag without publication', ({ operation, tag, failure }, { expect }) =>
    Effect.gen(function* () {
      if (failure === 'rejection') {
        requestPost.mockRejectedValue(new Error('write rejected'));
        requestPatch.mockRejectedValue(new Error('write rejected'));
        requestDelete.mockRejectedValue(new Error('write rejected'));
      } else {
        const response =
          failure === 'unsuccessful'
            ? { success: false, errors: [{ message: 'write rejected' }] }
            : { success: true, errors: [] };
        requestPost.mockResolvedValue(response);
        requestPatch.mockResolvedValue(response);
        requestDelete.mockResolvedValue(response);
      }
      const service = yield* TraceFlagService;
      const subscription = yield* PubSub.subscribe(service.traceFlagsChanged);
      const writes = {
        createDebugLevel: service.createDebugLevel({
          DeveloperName: 'Custom',
          MasterLabel: 'Custom',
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
        }),
        deleteDebugLevel: service.deleteDebugLevel('7dl000000000001'),
        updateDebugLevel: service.updateDebugLevel('7dl000000000001', { ApexCode: 'DEBUG' }),
        createTraceFlag: service.createTraceFlag('005000000000001', '7dl000000000001'),
        updateTraceFlag: service.updateTraceFlag('7tf000000000001'),
        deleteTraceFlag: service.deleteTraceFlag('7tf000000000001'),
        changeTraceFlagDebugLevel: service.changeTraceFlagDebugLevel('7tf000000000001', '7dl000000000001')
      };
      const error = yield* Effect.all([writes[operation]]).pipe(Effect.flip);
      expect(error._tag).toBe(tag);
      expect(error).toMatchObject({
        cause: {
          _tag: { rejection: 'RecordRequestError', unsuccessful: 'RecordRejectedError', malformed: 'SchemaError' }[
            failure
          ]
        }
      });
      expect(yield* PubSub.takeUpTo(subscription, 1)).toEqual([]);
    })
  );

  effectTest.effect('publishes a successful deletion even when expired-flag recreation fails', ({ expect }) =>
    Effect.gen(function* () {
      toolingQuery.mockResolvedValueOnce({
        totalSize: 1,
        done: true,
        records: [{ ...row(), ExpirationDate: new Date(NOW - 1).toISOString() }]
      });
      requestPost.mockRejectedValueOnce(new Error('create rejected'));
      const service = yield* TraceFlagService;
      const subscription = yield* PubSub.subscribe(service.traceFlagsChanged);
      const error = yield* service
        .ensureTraceFlag('005000000000001', Duration.minutes(15), 'DEVELOPER_LOG', '7dl000000000001')
        .pipe(Effect.flip);
      expect(error._tag).toBe('TraceFlagCreateError');
      expect(yield* PubSub.takeUpTo(subscription, 2)).toEqual([[]]);
    })
  );

  effectTest.effect.each([
    { targetOrg: {}, errorTag: 'NoTargetOrgConfiguredError' },
    { targetOrg: { orgId }, errorTag: 'UserIdNotFoundError' }
  ] as const)('reports $errorTag when cleanup has incomplete target org info', ({ targetOrg, errorTag }, { expect }) =>
    Effect.gen(function* () {
      const service = yield* TraceFlagService;
      yield* SubscriptionRef.set(yield* TargetOrgRef, targetOrg);
      expect(yield* service.cleanupExpired().pipe(Effect.flip)).toMatchObject({ _tag: errorTag });
    })
  );

  effectTest.effect.each(['missing', 'valid', 'expired', 'exact-expiry'] as const)(
    'cleans up only an expired trace flag: %s',
    (state, { expect }) =>
      Effect.gen(function* () {
        rows =
          state === 'missing'
            ? []
            : [
                {
                  ...row(),
                  ExpirationDate: new Date(
                    state === 'valid' ? NOW + 1 : state === 'expired' ? NOW - 1 : NOW
                  ).toISOString()
                }
              ];
        const service = yield* TraceFlagService;
        expect(yield* service.cleanupExpired()).toBe(state === 'expired');
        expect(requestDelete).toHaveBeenCalledTimes(state === 'expired' ? 1 : 0);
        if (state === 'expired') expect(requestDelete).toHaveBeenCalledWith(`${traceFlagPath}/${row().Id}`);
      })
  );

  effectTest.effect.each(['getOrCreateDebugLevel', 'ensureTraceFlag', 'cleanupExpired'] as const)(
    'rejects %s when the target org changes after lookup',
    (operation, { expect }) =>
      Effect.gen(function* () {
        const switchTargetOrg = yield* makeSwitchTargetOrg;
        const service = yield* TraceFlagService;
        const expired = [{ ...row(), ExpirationDate: new Date(NOW - 1).toISOString() }];
        toolingQuery.mockImplementationOnce(async () => {
          await switchTargetOrg();
          const records = operation === 'getOrCreateDebugLevel' ? [] : expired;
          return { totalSize: records.length, done: true, records };
        });
        const writes = {
          getOrCreateDebugLevel: service.getOrCreateDebugLevel(),
          ensureTraceFlag: service.ensureTraceFlag(
            '005000000000001',
            Duration.minutes(30),
            'DEVELOPER_LOG',
            '7dl000000000001'
          ),
          cleanupExpired: service.cleanupExpired()
        };
        expect(yield* Effect.all([writes[operation]]).pipe(Effect.flip)).toMatchObject({
          _tag: 'InactiveOrgOperationError',
          expectedOrgId: orgId,
          observedOrgId: otherOrgId
        });
        expect(requestPost).not.toHaveBeenCalled();
        expect(requestPatch).not.toHaveBeenCalled();
        expect(requestDelete).not.toHaveBeenCalled();
      })
  );

  effectTest.effect(
    'does not create a replacement in a newly selected org after deleting the expired flag',
    ({ expect }) =>
      Effect.gen(function* () {
        rows = [{ ...row(), ExpirationDate: new Date(NOW - 1).toISOString() }];
        requestDelete.mockImplementationOnce(yield* makeSwitchTargetOrg);
        const service = yield* TraceFlagService;
        expect(
          yield* service
            .ensureTraceFlag('005000000000001', Duration.minutes(30), 'DEVELOPER_LOG', '7dl000000000001')
            .pipe(Effect.flip)
        ).toMatchObject({
          _tag: 'InactiveOrgOperationError',
          expectedOrgId: orgId,
          observedOrgId: otherOrgId
        });
        expect(requestDelete).toHaveBeenCalledExactlyOnceWith(`${traceFlagPath}/${row().Id}`);
        expect(requestPost).not.toHaveBeenCalled();
      })
  );

  effectTest.effect('keeps the org from the replay debug-level lookup when ensuring a flag', ({ expect }) =>
    Effect.gen(function* () {
      debugRows = [{ Id: '7dl000000000001' }];
      const switchTargetOrg = yield* makeSwitchTargetOrg;
      toolingQuery.mockImplementationOnce(async () => {
        await switchTargetOrg();
        return { totalSize: 1, done: true, records: debugRows };
      });
      const service = yield* TraceFlagService;
      expect(yield* service.ensureTraceFlag('005000000000001').pipe(Effect.flip)).toMatchObject({
        _tag: 'InactiveOrgOperationError',
        expectedOrgId: orgId,
        observedOrgId: otherOrgId
      });
      expect(requestPost).not.toHaveBeenCalled();
    })
  );

  effectTest.effect('does not patch the trace flag after switching orgs during the debug-level patch', ({ expect }) =>
    Effect.gen(function* () {
      requestPatch.mockImplementationOnce(yield* makeSwitchTargetOrg);
      const service = yield* TraceFlagService;
      expect(
        yield* service.updateTraceFlag(row().Id, { debugLevelId: row().DebugLevelId }).pipe(Effect.flip)
      ).toMatchObject({
        _tag: 'InactiveOrgOperationError',
        expectedOrgId: orgId,
        observedOrgId: otherOrgId
      });
      expect(requestPatch).toHaveBeenCalledExactlyOnceWith(`${debugLevelPath}/${row().DebugLevelId}`, {
        ApexCode: 'FINEST',
        Visualforce: 'FINER'
      });
    })
  );

  effectTest.effect('does not reopen the default connection before the org watcher observes a switch', ({ expect }) =>
    Effect.gen(function* () {
      const otherOrgPatch = vi.fn<typeof requestPatch>().mockResolvedValue(undefined);
      requestPatch.mockImplementationOnce(async () => {
        // CLI config resolves a different org before the target-org watcher publishes it.
        defaultConnection.mockReturnValue(connectionFor(otherOrgId, otherOrgPatch));
      });
      const service = yield* TraceFlagService;
      yield* service.updateTraceFlag(row().Id, { debugLevelId: row().DebugLevelId });
      expect(defaultConnection).toHaveBeenCalledExactlyOnceWith(orgId);
      expect(requestPatch.mock.calls.map(([path]) => path)).toEqual([
        `${debugLevelPath}/${row().DebugLevelId}`,
        `${traceFlagPath}/${row().Id}`
      ]);
      expect(otherOrgPatch).not.toHaveBeenCalled();
    })
  );

  effectTest.effect('interrupts a cancelled ensure query without starting a write', ({ expect }) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<unknown>();
      toolingQuery.mockImplementationOnce(() => {
        started.resolve();
        return release.promise;
      });
      const service = yield* TraceFlagService;
      const running = yield* service
        .ensureTraceFlag('005000000000001', Duration.minutes(30), 'DEVELOPER_LOG', '7dl000000000001')
        .pipe(Effect.forkScoped);
      yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve({ totalSize: 0, done: true, records: [] })));
      yield* Effect.promise(() => started.promise);
      yield* Fiber.interrupt(running);
      expect(Exit.hasInterrupts(yield* Fiber.await(running))).toBe(true);
      expect(requestPost).not.toHaveBeenCalled();
      expect(requestPatch).not.toHaveBeenCalled();
      expect(requestDelete).not.toHaveBeenCalled();
    })
  );
});

it.effect('settles a native write before returning caller cancellation without refreshing', ({ expect }) =>
  Effect.gen(function* () {
    const { exit, traceFlagsChanged } = yield* Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<unknown>();
      requestPatch.mockImplementationOnce(() => {
        started.resolve();
        return release.promise;
      });
      const service = yield* TraceFlagService;
      const running = yield* service
        .changeTraceFlagDebugLevel('7tf000000000001', '7dl000000000001')
        .pipe(Effect.forkScoped);
      yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve(undefined)));
      yield* Effect.promise(() => started.promise);
      yield* Fiber.interrupt(running).pipe(Effect.forkScoped({ startImmediately: true }));
      yield* Effect.promise(() => setImmediate());
      expect(running.pollUnsafe()).toBeUndefined();
      release.resolve(undefined);
      return { exit: yield* Fiber.await(running), traceFlagsChanged: service.traceFlagsChanged };
    }).pipe(Effect.scoped, Effect.provide(graph));
    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect(queries).toHaveLength(0);
    expect(yield* PubSub.isShutdown(traceFlagsChanged)).toBe(true);
  })
);
