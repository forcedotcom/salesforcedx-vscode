/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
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
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ApexLogServiceLayer } from '../../../src/core/apexLogService.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';

const required = { Id: '07L000000000001', LogLength: 123, StartTime: '2026-11-02T00:00:00.000Z', Status: 'Success' };
const decode = Schema.decodeUnknownSync(ApexLogListItem);
it('preserves required fields and optional null/undefined/missing decoding exactly', () => {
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
it.each(['Id', 'LogLength', 'StartTime', 'Status'] as const)(
  'rejects missing/null required %s without loosening the wire schema',
  field => {
    expect(() => decode({ ...required, [field]: undefined })).toThrow();
    expect(() => decode({ ...required, [field]: null })).toThrow();
  }
);
it('does not coerce malformed numbers or optional relationships', () => {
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
const makeRuntime = (username?: string) =>
  ManagedRuntime.make(
    ApexLogServiceLayer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.mock(ConnectionService, {
            getConnection: () =>
              connectionFails
                ? Effect.fail(new NoWorkspaceOpenError({ message: 'no workspace' }))
                : Effect.succeed(connection)
          }),
          Layer.effect(
            TargetOrgRef,
            SubscriptionRef.make<DefaultOrgInfo>({
              orgId: Schema.decodeUnknownSync(OrgId)('00D000000000001'),
              ...(username ? { username } : {})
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
              refreshFailed: 'failed',
              orgChanged: id => `Org changed: ${id}`
            }
          })
        )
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

it('queries tooling logs with the default limit and preserves page order', async () => {
  pages = [[required], [{ ...required, Id: '07L000000000002' }]];
  const runtime = makeRuntime();
  try {
    expect(await runtime.runPromise(ApexLogService.use(service => service.listLogs()))).toEqual([
      required,
      { ...required, Id: '07L000000000002' }
    ]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.tooling).toBe(true);
    expect(queries[0]?.soql).toBe(
      'SELECT Id, Application, DurationMilliseconds, Location, LogLength, LogUserId, LogUser.Name, Operation, Request, StartTime, Status FROM ApexLog ORDER BY StartTime DESC, Id DESC LIMIT 25'
    );
  } finally {
    await runtime.dispose();
  }
});
it('preserves filter escaping, multi-user precedence, date syntax and custom limit', async () => {
  const runtime = makeRuntime();
  try {
    await runtime.runPromise(
      ApexLogService.use(service =>
        service.listLogs(50, {
          userId: '005000000000003',
          userIds: ['005000000000001', '005000000000002'],
          operationContains: "execute'Anonymous",
          startTimeAfter: '2026-11-02T00:00:00Z'
        })
      )
    );
    expect(queries[0]?.soql).toContain(
      "WHERE LogUserId IN ('005000000000001','005000000000002') AND Operation LIKE '%execute''Anonymous%' AND StartTime >= 2026-11-02T00:00:00.000Z ORDER BY StartTime DESC, Id DESC LIMIT 50"
    );
    await runtime.runPromise(
      ApexLogService.use(service => service.listLogs(5, { userId: '005000000000003', userIds: [] }))
    );
    expect(queries[1]?.soql).toContain("WHERE LogUserId = '005000000000003'");
  } finally {
    await runtime.dispose();
  }
});

it.each([null, undefined, 'missing'] as const)('preserves public optional-field ownership for %s', async value => {
  const fields = ['Application', 'DurationMilliseconds', 'LogUserId', 'LogUser', 'Operation'] as const;
  pages = [[{ ...required, ...(value === 'missing' ? {} : Object.fromEntries(fields.map(field => [field, value]))) }]];
  const runtime = makeRuntime();
  try {
    const logs = await runtime.runPromise(ApexLogService.use(service => service.listLogs()));
    expect(logs).toHaveLength(1);
    fields.forEach(field => expect(Object.hasOwn(logs[0], field)).toBe(value === undefined));
    expect(logs[0]).toEqual(
      value === undefined ? { ...required, ...Object.fromEntries(fields.map(field => [field, undefined])) } : required
    );
  } finally {
    await runtime.dispose();
  }
});

it('omits a null nested LogUser.Name through the public list API', async () => {
  pages = [[{ ...required, LogUser: { Name: null } }]];
  const runtime = makeRuntime();
  try {
    const [log] = await runtime.runPromise(ApexLogService.use(service => service.listLogs()));
    expect(log.LogUser).toEqual({});
    expect(Object.hasOwn(log.LogUser ?? {}, 'Name')).toBe(false);
  } finally {
    await runtime.dispose();
  }
});
it('omits the SOQL limit when collecting all paginated logs', async () => {
  pages = [[required], [{ ...required, Id: '07L000000000002' }]];
  const runtime = makeRuntime();
  try {
    expect(await runtime.runPromise(ApexLogService.use(service => service.listLogs(25, { noLimit: true })))).toEqual([
      required,
      { ...required, Id: '07L000000000002' }
    ]);
    expect(queries[0]?.soql).toContain('ORDER BY StartTime DESC');
    expect(queries[0]?.soql).not.toContain(' LIMIT ');
  } finally {
    await runtime.dispose();
  }
});
it('validates later query pages rather than returning malformed records', async () => {
  pages = [[required], [{ ...required, LogLength: 'bad' }]];
  const runtime = makeRuntime();
  try {
    expect(await runtime.runPromise(ApexLogService.use(service => service.listLogs()).pipe(Effect.flip))).toMatchObject(
      { _tag: 'SchemaError' }
    );
  } finally {
    await runtime.dispose();
  }
});
it.each(['log text', 123, null])(
  'uses the native connection/version/body URL and preserves body conversion: %s',
  async response => {
    request.mockResolvedValueOnce(response);
    const runtime = makeRuntime();
    try {
      expect(await runtime.runPromise(ApexLogService.use(service => service.getLogBody(required.Id)))).toBe(
        String(response)
      );
      expect(request).toHaveBeenCalledExactlyOnceWith({
        method: 'GET',
        url: `/tooling/sobjects/ApexLog/${required.Id}/Body`
      });
    } finally {
      await runtime.dispose();
    }
  }
);
it('retains a native body failure cause and preserves connection failures', async () => {
  const cause = new Error('request failed');
  request.mockRejectedValueOnce(cause);
  const runtime = makeRuntime();
  try {
    const service = await runtime.runPromise(ApexLogService);
    expect(await runtime.runPromise(service.getLogBody(required.Id).pipe(Effect.flip))).toMatchObject({
      _tag: 'ApexLogBodyFetchError',
      message: 'Failed to fetch ApexLog body: request failed',
      cause
    });
    connectionFails = true;
    expect(await runtime.runPromise(service.getLogBody(required.Id).pipe(Effect.flip))).toMatchObject({
      _tag: 'NoWorkspaceOpenError'
    });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it.each(['body', 'later-page'] as const)('interrupts pending %s work when the caller cancels', async method => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const runtime = makeRuntime();
  const service = await runtime.runPromise(ApexLogService);
  if (method === 'body')
    request.mockImplementationOnce(() => {
      started.resolve();
      return release.promise.then(() => 'late log');
    });
  else {
    pages = [[required], [required]];
    laterPageWait = release.promise;
    laterPageStarted = started.resolve;
  }
  const controller = new AbortController();
  const running =
    method === 'body'
      ? Effect.runPromiseExit(service.getLogBody(required.Id).pipe(Effect.asVoid), { signal: controller.signal })
      : Effect.runPromiseExit(service.listLogs().pipe(Effect.asVoid), { signal: controller.signal });
  await started.promise;
  try {
    controller.abort();
    const exit = await running;
    await runtime.dispose();
    expect(exit._tag).toBe('Failure');
    if (exit._tag === 'Failure') expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
  } finally {
    release.resolve();
    await runtime.dispose();
  }
});

it('reacquires the connection each poll and recovers after a failed connection lookup', async () => {
  const runtime = makeRuntime();
  try {
    const events = await runtime.runPromise(
      ApexLogService.use(service =>
        service
          .streamLogs({
            schedule: Schedule.recurs(1),
            pollOptions: index =>
              Effect.sync(() => {
                connectionFails = index === 0;
                return Option.some({});
              })
          })
          .pipe(Stream.runCollect)
      )
    );
    expect(events.map(event => event._tag)).toEqual(['QueryError', 'Log']);
    expect(events[0]).toMatchObject({ error: { _tag: 'NoWorkspaceOpenError' } });
    expect(queries).toHaveLength(1);
  } finally {
    await runtime.dispose();
  }
});

it('emits earlier pages before a refined queryMore error and recovers on the next poll', async () => {
  pages = [[required], [{ ...required, Id: '07L000000000002' }]];
  const queryMore = vi.spyOn(connection.tooling, 'queryMore').mockRejectedValueOnce({
    message: 'bad field',
    errorCode: 'INVALID_FIELD',
    fields: ['MissingField']
  });
  const runtime = makeRuntime();
  try {
    const events = await runtime.runPromise(
      ApexLogService.use(service =>
        service
          .streamLogs({
            schedule: Schedule.recurs(1)
          })
          .pipe(Stream.runCollect)
      )
    );
    expect(events.map(event => event._tag)).toEqual(['Log', 'QueryError', 'Log', 'Log']);
    expect(events[1]).toMatchObject({
      error: { _tag: 'FieldError', fields: ['MissingField'], soql: expect.stringContaining('FROM ApexLog') }
    });
  } finally {
    queryMore.mockRestore();
    await runtime.dispose();
  }
});

it('interrupts an unsettled streamed body when the caller scope closes', async () => {
  const started = Promise.withResolvers<void>();
  request.mockImplementationOnce(() => {
    started.resolve();
    return new Promise(() => {});
  });
  const runtime = makeRuntime();
  const service = await runtime.runPromise(ApexLogService);
  const scope = await Effect.runPromise(Scope.make());
  const fiber = await runtime.runPromise(
    service.streamLogs({ schedule: Schedule.recurs(0) }).pipe(Stream.runDrain, Effect.forkIn(scope))
  );
  await started.promise;
  try {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    const exit = await Effect.runPromise(Fiber.await(fiber));
    expect(exit._tag).toBe('Failure');
    if (exit._tag === 'Failure') expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
  } finally {
    await runtime.dispose();
  }
});

it('does not return a completed list captured before the current org changed', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  pages = [[required], [{ ...required, Id: '07L000000000002' }]];
  laterPageStarted = started.resolve;
  laterPageWait = release.promise;
  const runtime = makeRuntime();
  try {
    const running = runtime.runPromise(ApexLogService.use(service => service.listLogs()).pipe(Effect.flip));
    await started.promise;
    await runtime.runPromise(TargetOrgRef.use(ref => SubscriptionRef.set(ref, {})));
    release.resolve();
    expect(await running).toMatchObject({ _tag: 'InactiveOrgOperationError' });
  } finally {
    release.resolve();
    await runtime.dispose();
  }
});

it.each(['clear', 'change', 'username'] as const)(
  'rejects a stale first page after org %s without requesting its continuation',
  async action => {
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
    const runtime = makeRuntime(username);
    const running = runtime.runPromiseExit(ApexLogService.use(service => service.listLogs())).then(completed);
    try {
      await started.promise;
      await runtime.runPromise(
        TargetOrgRef.use(ref =>
          SubscriptionRef.set(
            ref,
            action === 'clear'
              ? {}
              : action === 'username'
                ? { orgId: Schema.decodeUnknownSync(OrgId)('00D000000000001'), username: 'second@example.com' }
                : { orgId: Schema.decodeUnknownSync(OrgId)('00D000000000002') }
          )
        )
      );
      await vi.waitFor(() => expect(completed).toHaveBeenCalledOnce());
      release.resolve();
      await query.mock.results[0].value;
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
    } finally {
      release.resolve();
      await runtime.dispose();
      await running;
      query.mockRestore();
      queryMore.mockRestore();
      getUsername.mockRestore();
    }
  }
);
