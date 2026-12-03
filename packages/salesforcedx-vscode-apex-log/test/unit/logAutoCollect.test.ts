/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ApexLogService,
  ChannelService,
  ConnectionService,
  FsService,
  FsServiceError,
  HashableUri,
  OrgId,
  SettingsChangePubSub,
  SettingsService,
  TargetOrgRef,
  WorkspaceService,
  type DefaultOrgInfo,
  type SalesforceVSCodeServicesApiV2,
  type TraceFlagItem
} from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as HashSet from 'effect/HashSet';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import { ApexLogServiceLayer } from 'salesforcedx-vscode-services/out/src/core/apexLogService';
import { ConnectionHost } from 'salesforcedx-vscode-services/out/src/core/connectionHost';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { createLogAutoCollect } from '../../src/logs/logAutoCollect';
import { CurrentTraceFlags, KnownLogIdsRef, LogCollectorStateRef } from '../../src/services/apexLogState';

const userOne = '005000000000001AAA';
const userTwo = '005000000000002AAA';
const orgOne = Schema.decodeUnknownSync(OrgId)('00D000000000001AAA');
const orgTwo = Schema.decodeUnknownSync(OrgId)('00D000000000002AAA');
const time = (seconds: number) => new Date(Date.UTC(2026, 9, 23, 12, 0, seconds)).toISOString();
const log = (index: number, StartTime = time(0), LogUserId = userOne) => ({
  Id: `07L${String(index).padStart(12, '0')}`,
  LogUserId,
  StartTime,
  LogLength: 10,
  Status: 'Success'
});
const traceFlag = (tracedEntityId: string, startDate = time(-3600)): TraceFlagItem => ({
  id: `trace-${tracedEntityId}`,
  tracedEntityId,
  startDate: new Date(startDate),
  expirationDate: new Date('2099-01-01'),
  logType: 'DEVELOPER_LOG',
  isActive: true
});

// Real service + apex-node decoder/query pagination; only SDK I/O and editor storage are fakes.
const setup = Effect.gen(function* () {
  const targetOrgRef = yield* SubscriptionRef.make<DefaultOrgInfo>({ orgId: orgOne });
  const traceFlagsRef = yield* SubscriptionRef.make([traceFlag(userOne), traceFlag(userTwo, time(-1800))]);
  const knownIdsRef = yield* Ref.make(HashSet.empty<string>());
  const collectorRef = yield* SubscriptionRef.make({ isCollecting: false, collectedCount: 0 });
  const intervalRef = yield* Ref.make(1);
  const settingsChanges = yield* PubSub.unbounded<vscode.ConfigurationChangeEvent>();
  const visible = yield* Ref.make([log(1)]);
  let remaining: ReturnType<typeof log>[] = [];
  const page = () => {
    const records = remaining.slice(0, 250);
    remaining = remaining.slice(250);
    return {
      totalSize: records.length + remaining.length,
      records,
      done: remaining.length === 0,
      ...(remaining.length > 0 ? { nextRecordsUrl: '/next' } : {})
    };
  };
  const query = vi.fn(async (soql: string) => {
    const rows = Effect.runSync(Ref.get(visible));
    const lowerBounds = [...soql.matchAll(/StartTime >= ([\dTZ:.-]+)/gu)].map(match => match[1]);
    const cursorTime = soql.match(/StartTime > ([\dTZ:.-]+)/u)?.[1];
    const cursorId = soql.match(/Id > '([^']+)'/u)?.[1];
    remaining = rows
      .filter(
        row =>
          lowerBounds.every(bound => row.StartTime >= bound) &&
          (cursorTime === undefined ||
            row.StartTime > cursorTime ||
            (row.StartTime === cursorTime && row.Id > (cursorId ?? '')))
      )
      .toSorted((a, b) => a.StartTime.localeCompare(b.StartTime) || a.Id.localeCompare(b.Id));
    return page();
  });
  const queryMore = vi.fn(async (_url: string) => page());
  const request = vi.fn((_orgId: string, _logId: string) => Promise.resolve('body'));
  const writeFile = vi.fn<FsService['Service']['writeFile']>(() => Effect.void);
  const channel = vi.fn((_message: string) => Effect.void);
  const connection = (orgId: string) =>
    ({
      tooling: { query, queryMore },
      request: ({ url }: { url: string }) => request(orgId, url.split('/').at(-2) ?? '')
    }) as unknown as Connection;
  const services = {
    ApexLogService,
    ChannelService,
    FsService,
    SettingsChangePubSub,
    SettingsService,
    TargetOrgRef,
    WorkspaceService
  };
  const servicesApi = { v2: { services } } as unknown as SalesforceVSCodeServicesApiV2;
  const workspaceInfo = {
    uri: URI.file('/project'),
    path: '/project',
    fsPath: '/project',
    isEmpty: false as const,
    isVirtualFs: false,
    cwd: '/project'
  };
  yield* createLogAutoCollect().pipe(
    Effect.provide(
      ApexLogServiceLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ConnectionService, {
              getConnection: () =>
                SubscriptionRef.get(targetOrgRef).pipe(Effect.map(org => connection(String(org.orgId))))
            }),
            Layer.succeed(TargetOrgRef, targetOrgRef),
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
    ),
    Effect.provideService(ExtensionProviderService, {
      getServicesApi: Effect.succeed(servicesApi)
    } as unknown as ExtensionProviderService['Service']),
    Effect.provideService(CurrentTraceFlags, traceFlagsRef),
    Effect.provideService(KnownLogIdsRef, knownIdsRef),
    Effect.provideService(LogCollectorStateRef, collectorRef),
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(ChannelService, { appendToChannel: channel }),
        Layer.succeed(TargetOrgRef, targetOrgRef),
        Layer.succeed(SettingsChangePubSub, settingsChanges),
        Layer.mock(SettingsService, { getValueOrElse: vi.fn().mockImplementation(() => Ref.get(intervalRef)) }),
        Layer.mock(WorkspaceService, { getWorkspaceInfoOrThrow: () => Effect.succeed(workspaceInfo) }),
        Layer.mock(FsService, {
          HashableUri,
          readDirectory: () =>
            Effect.succeed([URI.file(`/project/execute-anonymous-2026-10-23T12-00-00-${log(3).Id}`)]),
          isDirectory: () => Effect.succeed(true),
          writeFile
        })
      )
    ),
    Effect.forkScoped
  );
  const advance = (seconds = 2) => Effect.yieldNow.pipe(Effect.andThen(TestClock.adjust(Duration.seconds(seconds))));
  const refresh = SubscriptionRef.update(traceFlagsRef, flags => [...flags]);
  const setInterval = (seconds: number) =>
    Ref.set(intervalRef, seconds).pipe(
      Effect.andThen(PubSub.publish(settingsChanges, { affectsConfiguration: () => true }))
    );
  return {
    targetOrgRef,
    traceFlagsRef,
    knownIdsRef,
    collectorRef,
    visible,
    query,
    queryMore,
    request,
    writeFile,
    channel,
    advance,
    refresh,
    setInterval
  };
});
const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(TestClock.setTime(Date.parse(time(120))).pipe(Effect.andThen(program))).pipe(
      Effect.provide(TestClock.layer())
    )
  );
// Drain promise-backed SDK work, advancing enough virtual time for trigger debounce to settle.
const until = (assert: () => void) =>
  Effect.try(assert).pipe(
    Effect.retry(
      Schedule.recurs(3000).pipe(
        Schedule.tap(({ output }) =>
          Effect.yieldNow.pipe(Effect.andThen(TestClock.adjust(output < 20 ? Duration.millis(100) : Duration.zero)))
        )
      )
    )
  );

beforeEach(() => {
  Object.defineProperty(vscode.window, 'state', { configurable: true, value: { active: true } });
});

it('applies traced users/start dates, execute-anonymous exclusion, dedupe and storage', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* Ref.set(h.visible, [log(1, time(-4000)), log(2, time(-2000), userTwo), log(3), log(4)]);
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(1));
      expect(h.query.mock.calls[0][0]).toContain(`LogUserId IN ('${userOne}','${userTwo}')`);
      expect(h.writeFile).toHaveBeenCalledWith(
        expect.objectContaining({ path: `/project/.sfdx/tools/debug/logs/${log(4).Id}.log` }),
        'body'
      );
      yield* h.advance(3);
      expect(h.request).toHaveBeenCalledTimes(1);
      expect(yield* SubscriptionRef.get(h.collectorRef)).toEqual({ isCollecting: true, collectedCount: 1 });
    })
  ));

it('uses an exclusive (StartTime,Id) cursor, continuing tied timestamps without a row cap', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* Ref.set(
        h.visible,
        Array.from({ length: 503 }, (_, index) => log(index + 10))
      );
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(503));
      expect(h.queryMore).toHaveBeenCalledTimes(2);
      expect(h.query.mock.calls[0][0]).not.toContain(' LIMIT ');
      yield* Ref.update(h.visible, rows => [...rows, log(999)]);
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(504));
      expect(h.query.mock.calls.some(([soql]) => soql.includes(`Id > '${log(512).Id}'`))).toBe(true);
      expect(h.query.mock.calls.at(-1)?.[0]).toContain('ORDER BY StartTime ASC, Id ASC');
    })
  ));

it('overlaps recent timestamps to discover a late-visible earlier log', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* Ref.set(h.visible, [log(10, time(119))]);
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(1));
      yield* Ref.update(h.visible, rows => [...rows, log(9, time(118))]);
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(2));
      expect(h.query.mock.calls.at(-1)?.[0]).not.toContain('Id >');
      yield* h.advance(2);
      expect(h.writeFile).toHaveBeenCalledTimes(2);
    })
  ));

it.each(['body', 'storage'] as const)('retries a failed %s even after later pages advance', stage =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.setInterval(0);
      yield* Ref.set(
        h.visible,
        Array.from({ length: 251 }, (_, index) => log(index + 10, time(index - 1000)))
      );
      if (stage === 'body') h.request.mockRejectedValueOnce(new Error('retry body'));
      else
        h.writeFile.mockReturnValueOnce(
          Effect.fail(
            new FsServiceError({
              message: 'retry write',
              cause: new Error('write'),
              function: 'writeFile',
              filePath: '/log'
            })
          )
        );
      yield* h.advance();
      yield* until(() => expect(h.queryMore).toHaveBeenCalledTimes(1));
      yield* until(() => expect(HashSet.size(Effect.runSync(Ref.get(h.knownIdsRef)))).toBe(250));
      yield* h.refresh;
      yield* h.advance();
      yield* until(() => expect(HashSet.size(Effect.runSync(Ref.get(h.knownIdsRef)))).toBe(251));
      expect(h.query.mock.calls.at(-1)?.[0]).toContain(`StartTime >= ${time(-1000)}`);
    })
  )
);

it.each(['org', 'username'] as const)('interrupts a nonsettling body after %s switches; clears org state', identity =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      if (identity === 'username')
        yield* SubscriptionRef.set(h.targetOrgRef, { orgId: orgOne, username: 'first@example.com' });
      h.request.mockImplementationOnce(() => new Promise(() => {}));
      h.request.mockResolvedValue('new org body');
      yield* h.advance();
      yield* until(() => expect(h.request).toHaveBeenCalledTimes(1));
      yield* SubscriptionRef.set(
        h.targetOrgRef,
        identity === 'org' ? { orgId: orgTwo } : { orgId: orgOne, username: 'second@example.com' }
      );
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledWith(expect.anything(), 'new org body'));
      expect(h.writeFile).toHaveBeenCalledTimes(1);
      yield* SubscriptionRef.set(h.targetOrgRef, {});
      yield* h.advance(5);
      expect(h.request).toHaveBeenCalledTimes(2);
      expect(HashSet.size(yield* Ref.get(h.knownIdsRef))).toBe(0);
    })
  )
);

it.each([
  ['trace', 'body'],
  ['settings', 'body'],
  ['alias', 'body'],
  ['casing', 'body'],
  ['trace', 'storage'],
  ['settings', 'storage'],
  ['alias', 'storage'],
  ['casing', 'storage']
] as const)('finishes current %s refresh work during %s', (trigger, stage) =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* SubscriptionRef.set(h.targetOrgRef, { orgId: orgOne, username: 'first@example.com' });
      const finish = yield* Deferred.make<void>();
      if (stage === 'body')
        h.request.mockImplementationOnce(() => Effect.runPromise(Deferred.await(finish).pipe(Effect.as('body'))));
      else h.writeFile.mockReturnValueOnce(Deferred.await(finish));
      yield* h.advance();
      yield* until(() => expect(stage === 'body' ? h.request : h.writeFile).toHaveBeenCalledTimes(1));
      if (trigger === 'trace') yield* SubscriptionRef.set(h.traceFlagsRef, []);
      else if (trigger === 'settings') yield* h.setInterval(0);
      else
        yield* SubscriptionRef.set(h.targetOrgRef, {
          orgId: orgOne,
          username: trigger === 'casing' ? 'FIRST@example.com' : 'first@example.com',
          alias: 'new alias'
        });
      yield* h.advance(2);
      yield* Deferred.succeed(finish, undefined);
      yield* until(() => expect(HashSet.size(Effect.runSync(Ref.get(h.knownIdsRef)))).toBe(1));
      expect(h.writeFile).toHaveBeenCalledTimes(1);
      expect(h.request).toHaveBeenCalledTimes(1);
    })
  )
);

it('resets the cursor on trace filter changes, without resetting saved IDs', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(1));
      yield* SubscriptionRef.set(h.traceFlagsRef, [traceFlag(userTwo, time(-4000))]);
      yield* Ref.set(h.visible, [log(1), log(2, time(-2000), userTwo)]);
      yield* h.advance();
      yield* until(() => expect(h.writeFile).toHaveBeenCalledTimes(2));
      expect(
        h.query.mock.calls.some(
          ([soql]) =>
            soql.includes(`LogUserId IN ('${userTwo}')`) &&
            soql.includes(`StartTime >= ${time(-4000)}`) &&
            !soql.includes('Id >')
        )
      ).toBe(true);
    })
  ));

it('gates timer/settings polls on activity but permits explicit trace refresh with the timer disabled', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.advance();
      yield* until(() => expect(h.query).toHaveBeenCalledTimes(1));
      Object.defineProperty(vscode.window, 'state', { configurable: true, value: { active: false } });
      yield* h.setInterval(0);
      yield* h.advance(5);
      expect(h.query).toHaveBeenCalledTimes(1);
      yield* h.refresh;
      yield* h.advance();
      yield* until(() => expect(h.query).toHaveBeenCalledTimes(2));
      yield* h.advance(5);
      expect(h.query).toHaveBeenCalledTimes(2);
    })
  ));

it('rechecks trace expiration each poll without requiring a ref update', () =>
  run(
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.advance();
      yield* until(() => expect(h.query).toHaveBeenCalledTimes(1));
      const now = vi.spyOn(Date, 'now').mockReturnValue(new Date('2099-01-02').getTime());
      try {
        yield* h.advance(4);
        expect(h.query).toHaveBeenCalledTimes(1);
      } finally {
        now.mockRestore();
      }
    })
  ));
