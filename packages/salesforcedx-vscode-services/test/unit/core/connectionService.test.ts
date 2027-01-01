/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { AuthInfo, ConfigAggregator, Connection, Global, StateAggregator } from '@salesforce/core';
import coreFs from '@salesforce/core/fs';
import {
  AuthFields,
  ApexLogService,
  ChannelService,
  CliId,
  ConnectionService,
  QueryService,
  SettingsChangePubSub,
  TargetOrgRef,
  authFieldsFrom
} from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Context from 'effect/Context';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as Tracer from 'effect/Tracer';
import * as TestClock from 'effect/testing/TestClock';
import * as vscode from 'vscode';
import type * as NodeFs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { URI, Utils } from 'vscode-uri';
import { expectTypeOf } from 'vitest';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { ApexLogServiceLayer } from '../../../src/core/apexLogService.js';
import { ConnectionServiceLayer } from '../../../src/core/connectionService.js';
import { createConnectionRuntime } from '../../../src/core/connectionRuntime.js';
import { ConnectionWatcherLayer } from '../../../src/core/connectionWatchers.js';
import { UNAUTHENTICATED_USER } from '../../../src/core/connectionTelemetry.js';
import { HostFileSystem } from '../../../src/core/hostFileSystem.js';
import { NativeConnectionOperations } from '../../../src/core/nativeConnectionOperations.js';
import { foundationalLayers } from '../../../src/foundationalLayers.js';
import { QueryServiceLayer } from '../../../src/core/queryService.js';
import { OrgChanges } from '../../../src/core/defaultOrgRef.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { nativeHomedir, snapshotSfHome } from '../support/fixtureHome.mjs';
import { assertSdkHome, isolateSdkHome } from '../support/isolateSdkHome.js';

// eslint-disable-next-line vitest/unbound-method -- Instantiate the inherited SDK factory's generics, then immediately bind its required constructor receiver.
const sdkCreateAuth = (AuthInfo.create<AuthInfo.Options, AuthInfo>).bind(AuthInfo);
const sdkCreateConnection = Connection.create.bind(Connection);
const originalFs = coreFs.fs;
const usernameA = 'v4-connection-a@example.com';
const usernameB = 'v4-connection-b@example.com';
let home: string;
let auths: Map<string, AuthInfo>;
let webSettings: Record<string, unknown>;
const globalState = {
  get: vi.fn(),
  update: vi.fn().mockResolvedValue(undefined),
  keys: () => [],
  setKeysForSync: vi.fn()
};
const host = Layer.succeed(ConnectionHost, {
  globalState,
  messages: {
    expired: 'Access token expired or invalid.',
    expiredDetail: 'Please log in again.',
    login: 'Login',
    refreshFailed: 'Unable to refresh your access token.  Please login again.',
    orgChanged: orgId => `Org changed: ${orgId}`
  }
});
const graph = Layer.merge(
  ConnectionServiceLayer.pipe(
    Layer.provideMerge(foundationalLayers),
    Layer.provide(Layer.mergeAll(host, Layer.succeed(WebFileSystemProvider, { get: () => undefined })))
  ),
  Layer.mock(ChannelService, { appendToChannel: () => Effect.void })
);
const writeJson = async (directory: string, file: string, value: object) => {
  assertSdkHome(home);
  await coreFs.fs.promises.mkdir(directory, { recursive: true });
  await coreFs.fs.promises.writeFile(Utils.joinPath(URI.file(directory), file).fsPath, JSON.stringify(value));
};
const target = (value: string) =>
  writeJson(Global.SF_DIR, 'config.json', { 'target-org': value, 'org-api-version': '67.0' });
const initializeOrg = OrgChanges.use(changes =>
  changes.update(() =>
    Effect.succeed({ cliId: Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001') })
  )
);
const getConnection = (username?: string) => ConnectionService.use(service => service.getConnection(username));
const jsonResponse = <T>(promise: Promise<T>) =>
  Object.assign(promise, {
    stream: () => {
      throw new Error('Fixture request supports JSON responses only');
    }
  });
const readOrg = TargetOrgRef.pipe(Effect.flatMap(SubscriptionRef.get));
const enriched = TargetOrgRef.pipe(
  Effect.flatMap(ref =>
    SubscriptionRef.changes(ref).pipe(
      Stream.filter(org => org.userId !== undefined),
      Stream.take(1),
      Stream.runCollect,
      Effect.timeout(Duration.seconds(2))
    )
  )
);
const AccountRecord = Schema.Struct({ Name: Schema.String });
const queryRecords = QueryService.use(service => service.query({ soql: 'SELECT Name FROM Account' }, AccountRecord));
const installQueryResponses = (blockNext = false) => {
  const requests: string[] = [];
  const nextStarted = Promise.withResolvers<void>();
  const nextRelease = Promise.withResolvers<void>();
  if (!blockNext) nextRelease.resolve();
  vi.mocked(Connection.prototype.request).mockImplementation(function (this: Connection, request) {
    const url = typeof request === 'string' ? request : request.url;
    const parsed = new URL(url, 'https://fixture.example');
    if (parsed.searchParams.get('q')?.includes(' FROM User ')) {
      return jsonResponse(
        Promise.resolve({
          totalSize: 1,
          done: true,
          records: [{ Id: '005000000000001', Username: this.getUsername() }]
        })
      );
    }
    requests.push(url);
    if (parsed.pathname.endsWith('/query/query-next')) {
      nextStarted.resolve();
      return jsonResponse(nextRelease.promise.then(() => ({ totalSize: 3, done: true, records: [{ Name: 'Third' }] })));
    }
    return jsonResponse(
      Promise.resolve({
        totalSize: 3,
        done: false,
        nextRecordsUrl: '/services/data/v67.0/query/query-next',
        records: [{ Name: 'First' }, { Name: 'Second' }]
      })
    );
  });
  return { requests, nextStarted, nextRelease };
};

beforeEach(async ({ onTestFinished }) => {
  onTestFinished(await snapshotSfHome(nativeHomedir(), [usernameA, usernameB]));
  const testHome = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'v4-connection-home-'));
  onTestFinished(() => rm(testHome, { recursive: true, force: true }));
  home = testHome;
  isolateSdkHome(home);
  assertSdkHome(home);
  vi.stubEnv('FORCE_MEMFS', 'true');
  vi.stubEnv('SF_USE_GENERIC_UNIX_KEYCHAIN', 'true');
  vi.stubEnv('ESBUILD_PLATFORM', 'node');
  coreFs.setFs(coreFs.getVirtualFs());
  vi.mocked(vscode.window.showErrorMessage).mockResolvedValue(undefined);
  globalState.update.mockResolvedValue(undefined);
  // The SDK caches ConfigAggregator by project, but its global ConfigFile retains the previous home.
  await Promise.all([StateAggregator.clearInstanceAsync(), ConfigAggregator.clearInstance()]);
  webSettings = {
    instanceUrl: 'https://fixture.example',
    accessToken: 'fixture-secret',
    apiVersion: '67.0',
    sessionContext: {
      username: usernameA,
      orgId: '00D000000000001',
      userId: '005000000000001',
      namespacePrefix: '',
      isDevHub: false,
      isScratch: false,
      isSandbox: false
    }
  };
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: URI.file('/v4-connection-fixture'), name: 'fixture', index: 0 }]
  });
  vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation(uri =>
    coreFs.fs.promises.readFile(uri.scheme === 'memfs' ? uri.path : uri.fsPath)
  );
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    get: (key: string) => webSettings[key],
    update: vi.fn()
  } as unknown as vscode.WorkspaceConfiguration);
  await coreFs.fs.promises.mkdir('/v4-connection-fixture', { recursive: true });
  await target('AliasA');
  await writeJson(Global.SFDX_DIR, 'alias.json', { orgs: { AliasA: usernameA, AliasB: usernameB } });
  auths = new Map();
  for (const [username, orgId] of [
    [usernameA, '00D000000000001'],
    [usernameB, '00D000000000002']
  ]) {
    assertSdkHome(home);
    const auth = await sdkCreateAuth({
      accessTokenOptions: {
        instanceUrl: 'https://fixture.example',
        accessToken: 'fixture-secret',
        username,
        orgId,
        isDevHub: false,
        namespacePrefix: '',
        isScratch: false,
        isSandbox: false
      }
    });
    auth.update({ tracksSource: true, refreshToken: 'fixture-refresh-secret' });
    auths.set(username, auth);
  }
  vi.spyOn(AuthInfo, 'create').mockImplementation((options?: AuthInfo.Options) => {
    const auth = auths.get(options?.username ?? options?.accessTokenOptions?.username ?? usernameA);
    if (!auth) throw new Error('Unknown fixture username');
    return Promise.resolve(auth);
  });
  vi.spyOn(Connection, 'create').mockImplementation(options =>
    sdkCreateConnection({ ...options, connectionOptions: { version: '67.0' } })
  );
  vi.spyOn(Connection.prototype, 'request').mockImplementation(function (this: Connection) {
    return jsonResponse(
      Promise.resolve({ totalSize: 1, done: true, records: [{ Id: '005000000000001', Username: this.getUsername() }] })
    );
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  coreFs.setFs(originalFs);
  vi.unstubAllEnvs();
});

// Watcher debounce and enrichment timeouts use the live clock; the TTL tests control time explicitly.
it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect(
    'shares native SDK connections and real foundational aliases/config across calls; overrides do not select an org',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* initializeOrg;
        const connections = yield* Effect.all([getConnection(), getConnection('AliasA'), getConnection('AliasA')], {
          concurrency: 'unbounded'
        });
        expect(connections[0]).toBeInstanceOf(Connection);
        expect(connections.every(connection => connection === connections[0])).toBe(true);
        expect(AuthInfo.create).toHaveBeenCalledTimes(1);
        expect(Connection.create).toHaveBeenCalledTimes(1);
        yield* enriched;
        const before = yield* readOrg;
        expect(before).toMatchObject({
          username: usernameA,
          orgId: '00D000000000001',
          aliases: ['AliasA'],
          alias: 'AliasA'
        });
        const other = yield* getConnection('AliasB');
        expect(other.getUsername()).toBe(usernameB);
        expect(yield* readOrg).toEqual(before);
        expect(yield* ConnectionService.use(service => service.getAuthInfoFields('AliasA'))).not.toHaveProperty(
          'accessToken'
        );
        yield* ConnectionService.use(service => service.invalidateCachedConnections());
        expect(yield* getConnection('AliasA')).not.toBe(connections[0]);
      })
  );

  effectTest.effect.each(['node', 'web'])(
    'hashes and publishes telemetry identity through the %s connection layer',
    (platform, { expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', platform);
        auths.forEach(auth => {
          vi.spyOn(auth, 'save').mockResolvedValue(auth);
        });
        yield* initializeOrg;
        yield* OrgChanges.use(changes =>
          changes.update(current => Effect.succeed({ ...current, webUserId: UNAUTHENTICATED_USER }))
        );
        yield* getConnection();
        yield* enriched;

        const expected = 'fd084eb9b58a105ff8616fa3ed44e065984421fefb599d8c8ab7e5eb4ddbc683';
        expect(yield* readOrg).toMatchObject({ webUserId: expected });
        expect(globalState.update).toHaveBeenCalledWith('telemetryWebUserId', expected);
      })
  );

  effectTest.layer(ApexLogServiceLayer.pipe(Layer.provide(host)))(({ effect }) => {
    effect.each([
      ['cold', 'connection'],
      ['cold', 'auth-fields'],
      ['warm', 'connection'],
      ['warm', 'auth-fields']
    ] as const)(
      'lists logs through %s native org publication with username from %s',
      ([state, usernameSource], { expect }) =>
        Effect.gen(function* () {
          vi.stubEnv('ESBUILD_PLATFORM', 'web');
          const identityRelease = Promise.withResolvers<void>();
          const logRelease = Promise.withResolvers<void>();
          const published = vi.fn<Parameters<OrgChanges['Service']['subscribe']>[0]>(() => Promise.resolve());
          const completed = vi.fn();
          const logStarted = vi.fn();
          const record = {
            Id: '07L000000000001',
            LogLength: 1,
            StartTime: '2026-11-02T00:00:00.000Z',
            Status: 'Success'
          };
          if (state === 'warm') {
            yield* getConnection();
            yield* enriched;
          } else expect(yield* readOrg).toEqual({});
          if (usernameSource === 'auth-fields')
            vi.spyOn(Connection.prototype, 'getUsername').mockReturnValue(undefined);
          yield* OrgChanges.use(changes => changes.subscribe(published));
          vi.mocked(Connection.prototype.request).mockImplementation(request => {
            const url = typeof request === 'string' ? request : request.url;
            if (new URL(url, 'https://fixture.example').searchParams.get('q')?.includes(' FROM User '))
              return jsonResponse(
                identityRelease.promise.then(() => ({
                  totalSize: 1,
                  done: true,
                  records: [{ Id: '005000000000001', Username: usernameA }]
                }))
              );
            logStarted();
            return jsonResponse(logRelease.promise.then(() => ({ totalSize: 1, done: true, records: [record] })));
          });
          const running = yield* ApexLogService.use(service => service.listLogs()).pipe(
            Effect.exit,
            Effect.tap(exit => Effect.sync(() => completed(exit))),
            Effect.forkScoped
          );
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              identityRelease.resolve();
              logRelease.resolve();
            })
          );
          yield* Effect.promise(() => vi.waitFor(() => expect(logStarted).toHaveBeenCalledOnce()));
          yield* Effect.promise(() => setImmediate());
          expect(completed).not.toHaveBeenCalled();
          if (state === 'cold')
            expect(published.mock.calls.map(([snapshot]) => [snapshot.orgId, snapshot.username])).toContainEqual([
              '00D000000000001',
              undefined
            ]);
          identityRelease.resolve();
          yield* enriched;
          expect(yield* readOrg).toMatchObject({ orgId: '00D000000000001', username: usernameA });
          expect(completed).not.toHaveBeenCalled();
          logRelease.resolve();
          yield* Fiber.join(running);
          expect(completed).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ _tag: 'Success', value: [record] })
          );
        })
    );
  });

  effectTest.effect(
    'retains the precise native functions and full authorization records behind the public V2 shape',
    ({ expect }) =>
      Effect.gen(function* () {
        assertSdkHome(home);
        yield* Effect.promise(() => Promise.all([...auths.values()].map(auth => auth.save())));
        yield* initializeOrg;
        const native = yield* NativeConnectionOperations;
        const publicService = yield* ConnectionService;
        expect(native.listAllAuthorizations).toBe(publicService.listAllAuthorizations);
        expect(native.validateAccessTokenOrPromptReauth).toBe(publicService.validateAccessTokenOrPromptReauth);
        const records: Awaited<ReturnType<typeof AuthInfo.listAllAuthorizations>> =
          yield* native.listAllAuthorizations();
        expect(records.find(record => record.username === usernameA)).toMatchObject({
          orgId: '00D000000000001',
          oauthMethod: 'web',
          instanceUrl: 'https://fixture.example'
        });
        const connection = yield* getConnection('AliasA');
        yield* native.validateAccessTokenOrPromptReauth(connection);
      })
  );

  effectTest.effect('preserves missing-target errors while allowing an explicit authenticated org', ({ expect }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeJson(Global.SF_DIR, 'config.json', {}));
      yield* initializeOrg;
      expect(yield* getConnection().pipe(Effect.flip)).toMatchObject({
        _tag: 'NoTargetOrgConfiguredError',
        message: 'No target org configured'
      });
      expect(yield* ConnectionService.use(service => service.getAuthInfoFields()).pipe(Effect.flip)).toMatchObject({
        _tag: 'GetAuthFieldsError',
        message: 'No target org configured'
      });
      expect((yield* getConnection('AliasA')).getUsername()).toBe(usernameA);
      expect(yield* readOrg).not.toHaveProperty('orgId');
    })
  );

  effectTest.effect('deduplicates expired-token modals by username across connection invalidation', ({ expect }) =>
    Effect.gen(function* () {
      const auth = auths.get(usernameA);
      if (!auth) throw new Error('Missing fixture auth');
      auth.update({ refreshToken: undefined });
      vi.spyOn(Connection.prototype, 'identity').mockRejectedValue(new Error('expired'));
      yield* initializeOrg;
      const exits = yield* Effect.all([getConnection(), getConnection()], { concurrency: 'unbounded', mode: 'result' });
      expect(exits.every(exit => exit._tag === 'Failure')).toBe(true);
      expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
      yield* ConnectionService.use(service => service.invalidateCachedConnections());
      expect(yield* getConnection().pipe(Effect.flip)).toMatchObject({
        _tag: 'AccessTokenExpiredError',
        username: usernameA
      });
      expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
      expect(Connection.prototype.identity).toHaveBeenCalledTimes(1);
    })
  );

  effectTest.effect.each(['empty', 'failed'])(
    'retains the auth username when User SOQL is %s',
    (response, { expect }) =>
      Effect.gen(function* () {
        if (response === 'empty')
          vi.mocked(Connection.prototype.request).mockImplementation(() =>
            jsonResponse(Promise.resolve({ totalSize: 0, done: true, records: [] }))
          );
        else vi.mocked(Connection.prototype.request).mockRejectedValue(new Error('User query unavailable'));
        yield* initializeOrg;
        yield* getConnection();
        const orgs = yield* TargetOrgRef.pipe(
          Effect.flatMap(ref =>
            SubscriptionRef.changes(ref).pipe(
              Stream.filter(org => org.alias === 'AliasA'),
              Stream.take(1),
              Stream.runCollect,
              Effect.timeout(Duration.seconds(2))
            )
          )
        );
        expect(orgs[0]).toMatchObject({ username: usernameA, orgId: '00D000000000001', aliases: ['AliasA'] });
        expect(orgs[0].userId).toBeUndefined();
      })
  );

  effectTest.effect('reuses equal redacted web cache keys and starts one persistent auth save', ({ expect }) =>
    Effect.gen(function* () {
      vi.stubEnv('ESBUILD_PLATFORM', 'web');
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const auth = auths.get(usernameA);
      if (!auth) throw new Error('Missing fixture auth');
      vi.spyOn(auth, 'save').mockImplementation(async () => {
        entered.resolve();
        await release.promise;
        return auth;
      });
      yield* initializeOrg;
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
      const first = yield* getConnection('ignored');
      yield* Effect.promise(() => entered.promise);
      expect(yield* getConnection('also-ignored')).toBe(first);
      expect(AuthInfo.create).toHaveBeenCalledTimes(1);
      expect(auth.save).toHaveBeenCalledTimes(1);
      release.resolve();
    })
  );

  effectTest.effect(
    'keeps web cache credentials out of tracing and rebuilds for a changed session token',
    ({ expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', 'web');
        const auth = auths.get(usernameA);
        if (!auth) throw new Error('Missing fixture auth');
        vi.spyOn(auth, 'save').mockResolvedValue(auth);
        const spans: Tracer.Span[] = [];
        const tracer = Tracer.make({
          span: options => {
            const span = Tracer.nativeTracer.span(options);
            spans.push(span);
            return span;
          }
        });
        yield* initializeOrg;
        const first = yield* getConnection('ignored').pipe(Effect.withTracer(tracer));
        expect(yield* getConnection('ignored-again').pipe(Effect.withTracer(tracer))).toBe(first);
        webSettings.accessToken = 'new-fixture-secret';
        expect(yield* getConnection('ignored').pipe(Effect.withTracer(tracer))).not.toBe(first);
        expect(AuthInfo.create).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(spans.map(span => Object.fromEntries(span.attributes)))).not.toMatch(
          /fixture-secret|fixture-refresh-secret/
        );
      })
  );

  effectTest.effect(
    'preserves the configured alias for login and invalidates both reauth and connection caches',
    ({ expect }) =>
      Effect.gen(function* () {
        const auth = auths.get(usernameA);
        if (!auth) throw new Error('Missing fixture auth');
        auth.update({ refreshToken: undefined });
        vi.spyOn(Connection.prototype, 'identity')
          .mockRejectedValueOnce(new Error('expired'))
          .mockResolvedValue({ id: 'fixture' } as never);
        vi.mocked(vscode.window.showErrorMessage).mockResolvedValue('Login' as never);
        yield* initializeOrg;
        expect((yield* getConnection().pipe(Effect.flip))._tag).toBe('AccessTokenExpiredError');
        expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
          'sf.org.login.web',
          'https://fixture.example',
          'AliasA'
        );
        expect(yield* getConnection('AliasA')).toBeInstanceOf(Connection);
        expect(Connection.prototype.identity).toHaveBeenCalledTimes(2);
        expect(Connection.create).toHaveBeenCalledTimes(2);
      })
  );

  effectTest.layer(ConnectionWatcherLayer)(({ effect }) => {
    effect('refreshes aliases from disk while preserving the primary alias until it is removed', ({ expect }) =>
      Effect.gen(function* () {
        const added = Promise.withResolvers<void>();
        const removed = Promise.withResolvers<void>();
        yield* initializeOrg;
        yield* getConnection();
        yield* enriched;
        const changes = yield* OrgChanges;
        const subscription = yield* changes.subscribe(org => {
          if (org.aliases?.length === 2 && org.aliases.includes('NewAlias')) added.resolve();
          if (org.aliases?.length === 1 && org.aliases[0] === 'NewAlias') removed.resolve();
          return Promise.resolve();
        });
        yield* Effect.promise(() =>
          writeJson(Global.SFDX_DIR, 'alias.json', { orgs: { NewAlias: usernameA, AliasA: usernameA } })
        );
        yield* Effect.promise(() => added.promise);
        expect(yield* readOrg).toMatchObject({ username: usernameA, aliases: ['AliasA', 'NewAlias'] });
        yield* Effect.promise(() => writeJson(Global.SFDX_DIR, 'alias.json', { orgs: { NewAlias: usernameA } }));
        yield* Effect.promise(() => removed.promise);
        expect(yield* readOrg).toMatchObject({ username: usernameA, aliases: ['NewAlias'] });
        yield* subscription.stop;
      })
    );

    effect.each(['accessToken', 'instanceUrl', 'apiVersion'])(
      'refreshes default-org state on %s settings changes without a caller requesting a connection',
      (key, { expect }) =>
        Effect.gen(function* () {
          vi.stubEnv('ESBUILD_PLATFORM', 'web');
          auths.forEach(auth => {
            vi.spyOn(auth, 'save').mockResolvedValue(auth);
          });
          yield* initializeOrg;
          yield* getConnection();
          yield* enriched;
          webSettings.accessToken = 'new-fixture-secret';
          webSettings.sessionContext = {
            username: usernameB,
            orgId: '00D000000000002',
            userId: '005000000000002',
            namespacePrefix: '',
            isDevHub: false,
            isScratch: false,
            isSandbox: false
          };
          yield* SettingsChangePubSub.use(events =>
            PubSub.publish(events, {
              affectsConfiguration: section => section === `salesforce-web-console.${key}`
            })
          );
          const changed = yield* TargetOrgRef.pipe(
            Effect.flatMap(ref =>
              SubscriptionRef.changes(ref).pipe(
                Stream.filter(org => org.username === usernameB),
                Stream.take(1),
                Stream.runCollect,
                Effect.timeout(Duration.seconds(2))
              )
            )
          );
          expect(changed[0]).toMatchObject({ username: usernameB, orgId: '00D000000000002' });
          expect(Connection.create).toHaveBeenCalledTimes(2);
        })
    );
  });

  effectTest.effect('drops late enrichment when the default org ID has changed', ({ expect }) =>
    Effect.gen(function* () {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      const tracer = Tracer.make({
        span: options => {
          const span = Tracer.nativeTracer.span(options);
          const end = span.end.bind(span);
          span.end = (time, exit) => {
            end(time, exit);
            if (span.name === 'maybeUpdateDefaultOrgRef') finished.resolve();
          };
          return span;
        }
      });
      vi.mocked(Connection.prototype.request).mockImplementation(function (this: Connection) {
        const username = this.getUsername();
        return jsonResponse(
          (async () => {
            if (username === usernameB) {
              entered.resolve();
              await release.promise;
            }
            return { totalSize: 1, done: true, records: [{ Id: '005000000000001', Username: username }] };
          })()
        );
      });
      yield* initializeOrg;
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
      yield* getConnection();
      yield* enriched;
      yield* Effect.promise(() => target('AliasB'));
      yield* getConnection().pipe(Effect.withTracer(tracer));
      yield* Effect.promise(() => entered.promise);
      yield* Effect.promise(() => target('AliasA'));
      yield* getConnection();
      yield* enriched;
      release.resolve();
      yield* Effect.promise(() => finished.promise);
      expect(yield* readOrg).toMatchObject({
        username: usernameA,
        orgId: '00D000000000001',
        aliases: ['AliasA']
      });
    })
  );

  effectTest.effect(
    'shares the cached connection across parallel same-org acquisitions without changing org identity',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* initializeOrg;
        const connection = yield* getConnection();
        yield* enriched;
        const changes = yield* OrgChanges;
        const captured = yield* changes.snapshot;
        const orgId = captured.orgId;
        if (!orgId) throw new Error('Missing fixture org');
        const connections = yield* Effect.all(
          [
            getConnection(),
            ConnectionService.use(service => service.getConnectionForOrg(orgId)),
            ConnectionService.use(service => service.getConnectionForOrg(orgId))
          ],
          { concurrency: 'unbounded' }
        );
        expect(connections.every(value => value === connection)).toBe(true);
        expect(yield* changes.snapshot).toEqual(captured);
      })
  );

  effectTest.layer(QueryServiceLayer.pipe(Layer.provide(host)))(({ effect }) => {
    effect('uses the real query reader and lazily follows the captured SDK connection pagination', ({ expect }) =>
      Effect.gen(function* () {
        const response = installQueryResponses();
        yield* initializeOrg;
        yield* Effect.addFinalizer(() => Effect.sync(response.nextRelease.resolve));
        const result = yield* queryRecords;
        expect(result.totalSize).toBe(3);
        expect(response.requests).toHaveLength(1);
        expect(yield* Stream.runCollect(result.records)).toEqual([
          { Name: 'First' },
          { Name: 'Second' },
          { Name: 'Third' }
        ]);
        expect(response.requests).toHaveLength(2);
      })
    );

    effect('continues reading the captured connection after the configured default org changes', ({ expect }) =>
      Effect.gen(function* () {
        const response = installQueryResponses();
        yield* initializeOrg;
        yield* Effect.addFinalizer(() => Effect.sync(response.nextRelease.resolve));
        const result = yield* queryRecords;
        yield* Effect.promise(() => target('AliasB'));
        yield* getConnection();
        expect(yield* Stream.runCollect(result.records)).toEqual([
          { Name: 'First' },
          { Name: 'Second' },
          { Name: 'Third' }
        ]);
        expect(response.requests).toHaveLength(2);
      })
    );

    effect('accepts a record schema without adding caller services and replays lazy pages', ({ expect }) =>
      Effect.gen(function* () {
        const response = installQueryResponses();
        yield* initializeOrg;
        yield* Effect.addFinalizer(() => Effect.sync(response.nextRelease.resolve));
        const program = QueryService.use(service => service.query({ soql: 'SELECT Name FROM Account' }, AccountRecord));
        expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<QueryService>();
        const result = yield* program;
        expectTypeOf<Stream.Services<typeof result.records>>().toEqualTypeOf<never>();
        expect(response.requests).toHaveLength(1);
        expect(yield* result.records.pipe(Stream.take(1), Stream.runCollect)).toEqual([{ Name: 'First' }]);
        expect(response.requests).toHaveLength(1);
        for (const count of [2, 3]) {
          expect(yield* result.records.pipe(Stream.runCollect)).toEqual([
            { Name: 'First' },
            { Name: 'Second' },
            { Name: 'Third' }
          ]);
          expect(response.requests).toHaveLength(count);
        }
      })
    );
  });

  effectTest.effect(
    'retains connection, reauth, identity and dev-hub spans while memoizing dev-hub auth',
    ({ expect }) =>
      Effect.gen(function* () {
        const auth = auths.get(usernameA);
        if (!auth) throw new Error('Missing fixture auth');
        auth.update({ devHubUsername: usernameB, refreshToken: undefined });
        vi.spyOn(Connection.prototype, 'identity').mockResolvedValue({ id: 'fixture' } as never);
        const spans: Tracer.Span[] = [];
        const tracer = Tracer.make({
          span: options => {
            const span = Tracer.nativeTracer.span(options);
            spans.push(span);
            return span;
          }
        });
        yield* initializeOrg;
        yield* getConnection().pipe(Effect.withTracer(tracer));
        yield* enriched;
        expect(yield* readOrg).toMatchObject({ devHubOrgId: '00D000000000002' });
        yield* getConnection().pipe(Effect.withTracer(tracer));
        expect(
          vi
            .mocked(AuthInfo.create)
            .mock.calls.filter(([options]) => options && 'username' in options && options.username === usernameB)
        ).toHaveLength(1);
        expect(spans.filter(span => span.name === 'getDevHubId')).toHaveLength(1);
        for (const name of [
          'ConnectionService.connectionCache.get',
          'ConnectionService.runReauthLookup',
          'getUserFromUserSobject'
        ]) {
          expect(spans.some(span => span.name === name)).toBe(true);
        }
      })
  );
});

it.layer(graph, { buildPerTest: true })(effectTest => {
  effectTest.effect(
    'preserves desktop success TTL, immediately retries failures and marks only the actual concurrent miss',
    ({ expect }) =>
      Effect.gen(function* () {
        const spans: Tracer.Span[] = [];
        const tracer = Tracer.make({
          span: options => {
            const span = Tracer.nativeTracer.span(options);
            spans.push(span);
            return span;
          }
        });
        vi.mocked(AuthInfo.create).mockRejectedValueOnce(new Error('temporary auth read failure'));
        yield* Effect.gen(function* () {
          const service = yield* ConnectionService;
          expect((yield* service.getConnection('AliasA').pipe(Effect.flip))._tag).toBe('FailedToCreateAuthInfoError');
          const values = yield* Effect.all(
            [service.getConnection('AliasA'), service.getConnection('AliasA'), service.getConnection('AliasA')],
            { concurrency: 'unbounded' }
          );
          expect(values.every(value => value === values[0])).toBe(true);
          yield* TestClock.adjust(Duration.minutes(29));
          expect(yield* service.getConnection('AliasA')).toBe(values[0]);
          yield* TestClock.adjust(Duration.minutes(1));
          expect(yield* service.getConnection('AliasA')).not.toBe(values[0]);
          expect(AuthInfo.create).toHaveBeenCalledTimes(3);
        }).pipe(Effect.withTracer(tracer));
        const labels = spans
          .map(span => Object.fromEntries(span.attributes))
          .filter(attributes => attributes.connectionCache);
        expect(labels.filter(attributes => attributes.connectionCache === 'miss')).toHaveLength(2);
        expect(labels.filter(attributes => attributes.connectionCache === 'hit')).toHaveLength(3);
      })
  );

  effectTest.effect(
    'keeps reauth success for one minute and failure for thirty minutes using the real V4 clock',
    ({ expect }) =>
      Effect.gen(function* () {
        const auth = auths.get(usernameA);
        if (!auth) throw new Error('Missing fixture auth');
        auth.update({ refreshToken: undefined });
        const identity = vi.spyOn(Connection.prototype, 'identity').mockResolvedValue({ id: 'fixture' } as never);
        const service = yield* ConnectionService;
        yield* service.getConnection('AliasA');
        yield* TestClock.adjust(Duration.seconds(59));
        yield* service.getConnection('AliasA');
        expect(identity).toHaveBeenCalledTimes(1);
        yield* TestClock.adjust(Duration.seconds(1));
        yield* service.getConnection('AliasA');
        expect(identity).toHaveBeenCalledTimes(2);
        identity.mockRejectedValue(new Error('expired'));
        yield* TestClock.adjust(Duration.minutes(1));
        yield* service.getConnection('AliasA').pipe(Effect.flip);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
        yield* TestClock.adjust(Duration.minutes(29));
        yield* service.getConnection('AliasA').pipe(Effect.flip);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
        yield* TestClock.adjust(Duration.minutes(1));
        yield* service.getConnection('AliasA').pipe(Effect.flip);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(2);
      })
  );
});

it.effect('closes the native connection watchers when their owning graph is disposed', ({ expect }) =>
  Effect.gen(function* () {
    const close = vi.fn<() => void>();
    const registered = Promise.withResolvers<void>();
    const handles: NodeFs.FSWatcher[] = [];
    const watch = coreFs.fs.watch as (
      path: NodeFs.PathLike,
      listener: NodeFs.WatchListener<string>
    ) => NodeFs.FSWatcher;
    const watchHost = Layer.succeed(HostFileSystem, {
      get: () => ({
        watch: (path, listener) => {
          const handle = watch(path, listener);
          const originalClose = handle.close.bind(handle);
          vi.spyOn(handle, 'close').mockImplementation(() => {
            originalClose();
            close();
          });
          handles.push(handle);
          if (handles.length === 2) registered.resolve();
          return handle;
        }
      })
    });
    const watchers = ConnectionWatcherLayer.pipe(Layer.provideMerge(graph.pipe(Layer.provide(watchHost))));
    yield* initializeOrg.pipe(Effect.andThen(Effect.promise(() => registered.promise)), Effect.provide(watchers));
    expect(close).toHaveBeenCalledTimes(2);
  }).pipe(TestClock.withLive)
);

it('disposes the owning runtime once and reports its native finalizer failure', async () => {
  const defect = new Error('runtime finalizer failed');
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const cleanup = vi.fn<() => void>();
  const layer = Layer.effectDiscard(
    Effect.addFinalizer(() =>
      Effect.promise(() => {
        entered.resolve();
        return release.promise;
      }).pipe(
        Effect.tap(() => Effect.sync(cleanup)),
        Effect.andThen(Effect.die(defect))
      )
    )
  );
  const owner = await createConnectionRuntime(Layer.mergeAll(graph, layer), text =>
    text.replaceAll('fixture-secret', '<redacted>')
  );
  const signal = new AbortController().signal;
  expect((await owner.host.getConnection('AliasA', signal))._tag).toBe('Success');
  const first = owner.dispose();
  await entered.promise;
  expect((await owner.host.getConnection('AliasA', signal))._tag).toBe('Failure');
  release.resolve();
  const exit = await first;
  await owner.dispose();
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(
    exit._tag === 'Failure' && exit.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)
  ).toBe(true);
});

it('rolls back the acquired real graph when later startup fails', async () => {
  const defect = new Error('startup failed');
  const cleanup = vi.fn<() => void>();
  const failed = Layer.effectDiscard(
    OrgChanges.pipe(
      Effect.flatMap(() => Effect.addFinalizer(() => Effect.sync(cleanup)).pipe(Effect.andThen(Effect.die(defect))))
    )
  ).pipe(Layer.provideMerge(graph));
  await expect(createConnectionRuntime(failed, text => text)).rejects.toBeDefined();
  expect(cleanup).toHaveBeenCalledTimes(1);
});

it('honors cancellation of a consumer-owned V2 call without disposing the shared owner', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.mocked(AuthInfo.create).mockImplementation(async () => {
    entered.resolve();
    await release.promise;
    const auth = auths.get(usernameA);
    if (!auth) throw new Error('Missing fixture auth');
    return auth;
  });
  const owner = await createConnectionRuntime(graph, text => text);
  const service = Context.get(owner.v2.services.prebuiltServicesDependencies, ConnectionService);
  const controller = new AbortController();
  try {
    const operation = Effect.runPromiseExit(service.getConnection('AliasA'), { signal: controller.signal });
    await entered.promise;
    controller.abort();
    const exit = await operation;
    expect(Exit.isFailure(exit) && exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
    release.resolve();
    expect((await owner.host.getConnection('AliasA', new AbortController().signal))._tag).toBe('Success');
  } finally {
    release.resolve();
    await owner.dispose();
  }
});

it('redacts formatted V4 owner and V2 prebuilt-layer messages, causes and annotations', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.mocked(Connection.prototype.request).mockRejectedValue(new Error('Bearer fixture-secret'));
  const owner = await createConnectionRuntime(graph, text => text.replaceAll('fixture-secret', '<redacted>'));
  const ref = Context.get(owner.v2.services.prebuiltServicesDependencies, TargetOrgRef);
  try {
    await Effect.runPromise(
      SubscriptionRef.set(ref, { cliId: Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001') })
    );
    await Effect.runPromise(
      Effect.logError('fixture-secret', Cause.die(new Error('fixture-secret'))).pipe(
        Effect.annotateLogs({ credential: 'fixture-secret' }),
        Effect.provide(owner.v2.services.prebuiltServicesLayer)
      )
    );
    expect((await owner.host.getConnection(undefined, new AbortController().signal))._tag).toBe('Success');
    await Effect.runPromise(
      SubscriptionRef.changes(ref).pipe(
        Stream.filter(org => org.alias === 'AliasA'),
        Stream.take(1),
        Stream.runCollect
      )
    );
    expect(log.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('fixture-secret');
    expect(JSON.stringify(log.mock.calls)).toContain('<redacted>');
  } finally {
    await owner.dispose();
  }
});

it('retains available auth identity when optional SDK fields are explicitly undefined', () => {
  const fields = authFieldsFrom({
    orgId: '00D000000000001',
    username: usernameA,
    tracksSource: undefined,
    instanceName: undefined,
    isScratch: undefined
  });
  expect(Option.isSome(fields)).toBe(true);
  if (Option.isSome(fields)) {
    expect(Option.getOrUndefined(fields.value.orgId)).toBe('00D000000000001');
    expect(Option.isNone(fields.value.tracksSource)).toBe(true);
    expect(Schema.encodeSync(AuthFields)(fields.value)).toEqual({ orgId: '00D000000000001', username: usernameA });
  }
});
