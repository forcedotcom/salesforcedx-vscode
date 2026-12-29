/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import type { Connection } from '@salesforce/core';
import {
  ApexLogListItem,
  ApexLogService,
  ConnectionService,
  NoWorkspaceOpenError,
  OrgId,
  TargetOrgRef,
  type DefaultOrgInfo,
  type QueryOptions
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { test } from 'vitest';
import { ApexLogServiceLayer } from '../../../src/core/apexLogService.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';

const required = { Id: '07L000000000001', LogLength: 123, StartTime: '2026-11-02T00:00:00.000Z', Status: 'Success' };
const decode = Schema.decodeUnknownSync(ApexLogListItem);
test('preserves required fields and optional null/undefined/missing decoding exactly', () => {
  expect(decode(required)).toEqual(required);
  expect(decode({ ...required, Application: null, LogUser: null, DurationMilliseconds: null })).toEqual(required);
  expect(decode({ ...required, Application: undefined })).toEqual({ ...required, Application: undefined });
  expect(Object.hasOwn(decode({ ...required, Application: undefined }), 'Application')).toBe(true);
  expect(decode({ ...required, LogUser: { Name: null } })).toEqual({ ...required, LogUser: {} });
  expect(Object.hasOwn(decode(required), 'Application')).toBe(false);
  expect(Object.hasOwn(decode({ ...required, Application: null }), 'Application')).toBe(false);
  expect(Object.hasOwn(decode({ ...required, LogUser: { Name: null } }).LogUser ?? {}, 'Name')).toBe(false);
  expect(decode({ ...required, LogUser: { Name: 'User' }, DurationMilliseconds: 0, Application: '' })).toEqual({
    ...required,
    LogUser: { Name: 'User' },
    DurationMilliseconds: 0,
    Application: ''
  });
});
test.each(['Id', 'LogLength', 'StartTime', 'Status'] as const)(
  'rejects missing/null required %s without loosening the wire schema',
  field => {
    expect(() => decode({ ...required, [field]: undefined })).toThrow();
    expect(() => decode({ ...required, [field]: null })).toThrow();
  }
);
test('does not coerce malformed numbers or optional relationships', () => {
  expect(() => decode({ ...required, DurationMilliseconds: '5' })).toThrow();
  expect(() => decode({ ...required, LogUser: 'User' })).toThrow();
});

const queries: QueryOptions[] = [];
let pages: readonly unknown[][];
let connectionFails: boolean;
let laterPageWait: Promise<void> | undefined;
let laterPageStarted: (() => void) | undefined;
const request = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const tooling = {
  query: async (soql: string) => {
    queries.push({ soql, tooling: true });
    return {
      totalSize: pages.flat().length,
      records: pages[0],
      done: pages.length === 1,
      ...(pages.length === 1 ? {} : { nextRecordsUrl: '/page/1' })
    };
  },
  queryMore: async (next: string) => {
    laterPageStarted?.();
    await (laterPageWait ?? Promise.resolve());
    const index = Number(next.split('/').at(-1));
    return {
      totalSize: pages.flat().length,
      records: pages[index],
      done: index === pages.length - 1,
      ...(index === pages.length - 1 ? {} : { nextRecordsUrl: `/page/${index + 1}` })
    };
  }
};
const connection = {
  instanceUrl: 'https://fixture.example',
  getApiVersion: () => '68.0',
  getUsername: () => undefined,
  getAuthInfoFields: () => ({ orgId: '00D000000000001' }),
  tooling,
  request
} as unknown as Connection;
const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const graph = ApexLogServiceLayer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(ConnectionService, {
        getConnection: () =>
          connectionFails
            ? Effect.fail(new NoWorkspaceOpenError({ message: 'no workspace' }))
            : Effect.succeed(connection)
      }),
      Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>({ orgId })),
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
          refreshFailed: 'failed',
          orgChanged: id => `Org changed: ${id}`
        }
      })
    )
  )
);
beforeEach(() => {
  queries.splice(0);
  pages = [[required]];
  connectionFails = false;
  laterPageWait = undefined;
  laterPageStarted = undefined;
  request.mockResolvedValue('log body');
});

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect('queries tooling logs with the default limit and preserves page order', ({ expect }) =>
    Effect.gen(function* () {
      pages = [[required], [{ ...required, Id: '07L000000000002' }]];
      const service = yield* ApexLogService;
      expect(yield* service.listLogs()).toEqual([required, { ...required, Id: '07L000000000002' }]);
      expect(queries).toHaveLength(1);
      expect(queries[0]?.tooling).toBe(true);
      expect(queries[0]?.soql).toBe(
        'SELECT Id, Application, DurationMilliseconds, Location, LogLength, LogUserId, LogUser.Name, Operation, Request, StartTime, Status FROM ApexLog ORDER BY StartTime DESC, Id DESC LIMIT 25'
      );
    })
  );
  effectTest.effect('preserves filter escaping, multi-user precedence, date syntax and custom limit', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* ApexLogService;
      yield* service.listLogs(50, {
        userId: '005000000000003',
        userIds: ['005000000000001', '005000000000002'],
        operationContains: "execute'Anonymous",
        startTimeAfter: '2026-11-02T00:00:00Z'
      });
      expect(queries[0]?.soql).toContain(
        "WHERE LogUserId IN ('005000000000001','005000000000002') AND Operation LIKE '%execute''Anonymous%' AND StartTime >= 2026-11-02T00:00:00.000Z ORDER BY StartTime DESC, Id DESC LIMIT 50"
      );
      yield* service.listLogs(5, { userId: '005000000000003', userIds: [] });
      expect(queries[1]?.soql).toContain("WHERE LogUserId = '005000000000003'");
    })
  );

  effectTest.effect.each([null, undefined, 'missing'] as const)(
    'preserves public optional-field ownership for %s',
    (value, { expect }) =>
      Effect.gen(function* () {
        const fields = ['Application', 'DurationMilliseconds', 'LogUserId', 'LogUser', 'Operation'] as const;
        pages = [
          [{ ...required, ...(value === 'missing' ? {} : Object.fromEntries(fields.map(field => [field, value]))) }]
        ];
        const service = yield* ApexLogService;
        const logs = yield* service.listLogs();
        expect(logs).toHaveLength(1);
        fields.forEach(field => expect(Object.hasOwn(logs[0], field)).toBe(value === undefined));
        expect(logs[0]).toEqual(
          value === undefined
            ? { ...required, ...Object.fromEntries(fields.map(field => [field, undefined])) }
            : required
        );
      })
  );

  effectTest.effect('omits a null nested LogUser.Name through the public list API', ({ expect }) =>
    Effect.gen(function* () {
      pages = [[{ ...required, LogUser: { Name: null } }]];
      const service = yield* ApexLogService;
      const [log] = yield* service.listLogs();
      expect(log.LogUser).toEqual({});
      expect(Object.hasOwn(log.LogUser ?? {}, 'Name')).toBe(false);
    })
  );
  effectTest.effect('omits the SOQL limit when collecting all paginated logs', ({ expect }) =>
    Effect.gen(function* () {
      pages = [[required], [{ ...required, Id: '07L000000000002' }]];
      const service = yield* ApexLogService;
      expect(yield* service.listLogs(25, { noLimit: true })).toEqual([
        required,
        { ...required, Id: '07L000000000002' }
      ]);
      expect(queries[0]?.soql).toContain('ORDER BY StartTime DESC');
      expect(queries[0]?.soql).not.toContain(' LIMIT ');
    })
  );
  effectTest.effect('validates later query pages rather than returning malformed records', ({ expect }) =>
    Effect.gen(function* () {
      pages = [[required], [{ ...required, LogLength: 'bad' }]];
      const service = yield* ApexLogService;
      expect(yield* service.listLogs().pipe(Effect.flip)).toMatchObject({ _tag: 'SchemaError' });
    })
  );
  effectTest.effect.each(['log text', 123, null])(
    'uses the native connection/version/body URL and preserves body conversion: %s',
    (response, { expect }) =>
      Effect.gen(function* () {
        request.mockResolvedValueOnce(response);
        const service = yield* ApexLogService;
        expect(yield* service.getLogBody(required.Id)).toBe(String(response));
        expect(request).toHaveBeenCalledExactlyOnceWith({
          method: 'GET',
          url: `/tooling/sobjects/ApexLog/${required.Id}/Body`
        });
      })
  );
  effectTest.effect('retains a native body failure cause and preserves connection failures', ({ expect }) =>
    Effect.gen(function* () {
      const cause = new Error('request failed');
      request.mockRejectedValueOnce(cause);
      const service = yield* ApexLogService;
      expect(yield* service.getLogBody(required.Id).pipe(Effect.flip)).toMatchObject({
        _tag: 'ApexLogBodyFetchError',
        message: 'Failed to fetch ApexLog body: request failed',
        cause
      });
      connectionFails = true;
      expect(yield* service.getLogBody(required.Id).pipe(Effect.flip)).toMatchObject({
        _tag: 'NoWorkspaceOpenError'
      });
      expect(request).toHaveBeenCalledTimes(1);
    })
  );

  effectTest.effect.each(['body', 'later-page'] as const)(
    'interrupts pending %s work when the caller cancels',
    (method, { expect }) =>
      Effect.gen(function* () {
        const started = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const service = yield* ApexLogService;
        if (method === 'body') {
          request.mockImplementationOnce(() => {
            started.resolve();
            return release.promise.then(() => 'late log');
          });
        } else {
          pages = [[required], [required]];
          laterPageWait = release.promise;
          laterPageStarted = started.resolve;
        }
        const operation =
          method === 'body'
            ? service.getLogBody(required.Id).pipe(Effect.asVoid)
            : service.listLogs().pipe(Effect.asVoid);
        const running = yield* Effect.forkScoped(operation);
        yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve()));
        yield* Effect.promise(() => started.promise);
        yield* Fiber.interrupt(running);
        expect(Exit.hasInterrupts(yield* Fiber.await(running))).toBe(true);
      })
  );

  effectTest.effect('reacquires the connection each poll and recovers after a failed connection lookup', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* ApexLogService;
      const events = yield* service
        .streamLogs({
          schedule: Schedule.recurs(1),
          pollOptions: index =>
            Effect.sync(() => {
              connectionFails = index === 0;
              return Option.some({});
            })
        })
        .pipe(Stream.runCollect);
      expect(events.map(event => event._tag)).toEqual(['QueryError', 'Log']);
      expect(events[0]).toMatchObject({ error: { _tag: 'NoWorkspaceOpenError' } });
      expect(queries).toHaveLength(1);
    })
  );

  effectTest.effect(
    'emits earlier pages before a refined queryMore error and recovers on the next poll',
    ({ expect }) =>
      Effect.gen(function* () {
        pages = [[required], [{ ...required, Id: '07L000000000002' }]];
        const queryMore = vi.spyOn(connection.tooling, 'queryMore').mockRejectedValueOnce({
          message: 'bad field',
          errorCode: 'INVALID_FIELD',
          fields: ['MissingField']
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => queryMore.mockRestore()));
        const service = yield* ApexLogService;
        const events = yield* service.streamLogs({ schedule: Schedule.recurs(1) }).pipe(Stream.runCollect);
        expect(events.map(event => event._tag)).toEqual(['Log', 'QueryError', 'Log', 'Log']);
        expect(events[1]).toMatchObject({
          error: { _tag: 'FieldError', fields: ['MissingField'], soql: expect.stringContaining('FROM ApexLog') }
        });
      })
  );

  effectTest.effect('interrupts an unsettled streamed body when the caller scope closes', ({ expect }) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      request.mockImplementationOnce(() => {
        started.resolve();
        return new Promise(() => {});
      });
      const service = yield* ApexLogService;
      const scope = yield* Scope.fork(yield* Scope.Scope);
      const fiber = yield* service
        .streamLogs({ schedule: Schedule.recurs(0) })
        .pipe(Stream.runDrain, Effect.forkIn(scope));
      yield* Effect.promise(() => started.promise);
      yield* Scope.close(scope, Exit.void);
      const exit = yield* Fiber.await(fiber);
      expect(exit._tag).toBe('Failure');
      if (exit._tag === 'Failure') expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
    })
  );

  effectTest.effect('does not return a completed list captured before the current org changed', ({ expect }) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      pages = [[required], [{ ...required, Id: '07L000000000002' }]];
      laterPageStarted = started.resolve;
      laterPageWait = release.promise;
      const service = yield* ApexLogService;
      const ref = yield* TargetOrgRef;
      const running = yield* service.listLogs().pipe(Effect.flip, Effect.forkScoped);
      yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve()));
      yield* Effect.promise(() => started.promise);
      yield* SubscriptionRef.set(ref, {});
      release.resolve();
      expect(yield* Fiber.join(running)).toMatchObject({ _tag: 'InactiveOrgOperationError' });
    })
  );

  effectTest.effect.each(['clear', 'change', 'username'] as const)(
    'rejects a stale first page after org %s without requesting its continuation',
    (action, { expect }) =>
      Effect.gen(function* () {
        const started = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const query = vi.spyOn(tooling, 'query').mockImplementationOnce(async () => {
          started.resolve();
          await release.promise;
          return { totalSize: 2, done: false, records: [required], nextRecordsUrl: '/next' };
        });
        const queryMore = vi.spyOn(tooling, 'queryMore').mockImplementationOnce(() => new Promise(() => {}));
        const completed = vi.fn();
        const username = action === 'username' ? 'first@example.com' : undefined;
        const getUsername = vi.spyOn(connection, 'getUsername').mockReturnValue(username);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            query.mockRestore();
            queryMore.mockRestore();
            getUsername.mockRestore();
          })
        );
        const service = yield* ApexLogService;
        const ref = yield* TargetOrgRef;
        if (username) yield* SubscriptionRef.set(ref, { orgId, username });
        yield* service.listLogs().pipe(
          Effect.exit,
          Effect.tap(exit => Effect.sync(() => completed(exit))),
          Effect.forkScoped
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve()));
        yield* Effect.promise(() => started.promise);
        yield* SubscriptionRef.set(
          ref,
          action === 'clear'
            ? {}
            : action === 'username'
              ? { orgId, username: 'second@example.com' }
              : { orgId: Schema.decodeUnknownSync(OrgId)('00D000000000002') }
        );
        yield* Effect.promise(() => vi.waitFor(() => expect(completed).toHaveBeenCalledOnce()));
        release.resolve();
        yield* Effect.promise(() => query.mock.results[0].value);
        expect(completed.mock.calls[0][0]).toMatchObject({
          _tag: 'Failure',
          cause: {
            reasons: expect.arrayContaining([
              expect.objectContaining({
                _tag: 'Fail',
                error: expect.objectContaining({ _tag: 'InactiveOrgOperationError' })
              })
            ])
          }
        });
        expect(queryMore).not.toHaveBeenCalled();
      })
  );
});
