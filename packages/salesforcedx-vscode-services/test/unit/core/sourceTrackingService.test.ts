/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { AuthInfo, Connection, Global, Org, SfProject, StateAggregator } from '@salesforce/core';
import coreFs from '@salesforce/core/fs';
import {
  ComponentSet,
  ComponentStatus,
  DeployResult,
  RegistryAccess,
  RequestStatus,
  RetrieveResult
} from '@salesforce/source-deploy-retrieve';
import { SourceTracking } from '@salesforce/source-tracking';
import { ShadowRepo } from '@salesforce/source-tracking/lib/shared/local/localShadowRepo.js';
import {
  ConfigService,
  ConnectionService,
  MetadataDescribeService,
  OrgId,
  OrgMetadataCatalogChangePubSub,
  SourceTrackingService,
  TargetOrgRef
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Duration from 'effect/Duration';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import assert from 'node:assert/strict';
import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { catalogReaderLayers } from '../../../src/catalogLayers.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { OrgChanges } from '../../../src/core/defaultOrgRef.js';
import { MetadataOperationOrg } from '../../../src/core/metadataOperationOrg.js';
import { SourceTrackingResultUpdates } from '../../../src/core/sourceTrackingService.js';
import { OrgCatalogState } from '../../../src/orgCatalog/orgCatalogState.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { nativeHomedir, snapshotSfHome } from '../support/fixtureHome.mjs';
import { assertSdkHome, isolateSdkHome } from '../support/isolateSdkHome.js';
import { installVscodeFs } from '../support/vscodeFs.js';

const originalFs = coreFs.fs;
const sdkCreateConnection = Connection.create.bind(Connection);
let orgId: OrgId;
let fixtureOrgNumber = 0;
const directories: string[] = [];
const host = Layer.succeed(ConnectionHost, {
  globalState: { get: vi.fn(), update: () => Promise.resolve(undefined), keys: () => [], setKeysForSync: vi.fn() },
  messages: {
    expired: 'expired',
    expiredDetail: 'expired',
    login: 'login',
    refreshFailed: 'failed',
    orgChanged: id => `Org changed: ${id}`
  }
});
const graph = catalogReaderLayers.pipe(
  Layer.provide(Layer.merge(host, Layer.succeed(WebFileSystemProvider, { get: () => undefined })))
);
const jsonResponse = <T>(promise: Promise<T>) =>
  Object.assign(promise, {
    stream: () => {
      throw new Error('JSON fixture only');
    }
  });
const member = (name: string, revision = 1, deleted = false) => ({
  MemberIdOrName: name,
  MemberType: 'ApexClass',
  MemberName: name,
  IsNameObsolete: deleted,
  IsNewMember: true,
  RevisionCounter: revision,
  ChangedBy: '005000000000001',
  LastModifiedDate: '2026-10-30T00:00:00.000Z'
});
let members: ReturnType<typeof member>[];
const start = async (enabled = true) => {
  // The SDK owns its process-wide remote cache. Isolate fixtures with distinct orgs, not private cache inspection.
  orgId = Schema.decodeUnknownSync(OrgId)(`00D${String(++fixtureOrgNumber).padStart(12, '0')}`);
  const directory = await mkdtemp(`${process.env.RUNNER_TEMP ?? tmpdir()}/v4-tracking-`);
  directories.push(directory);
  const root = URI.file(directory);
  const assertHome = isolateSdkHome(Utils.joinPath(root, 'home').fsPath);
  assertHome();
  const classes = Utils.joinPath(root, 'force-app', 'main', 'default', 'classes');
  await coreFs.fs.promises.mkdir(classes.fsPath, { recursive: true });
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(root, 'sfdx-project.json').fsPath,
    JSON.stringify({
      packageDirectories: [{ path: 'force-app', default: true }],
      namespace: '',
      sourceApiVersion: '67.0'
    })
  );
  await coreFs.fs.promises.mkdir(Utils.joinPath(root, '.sf').fsPath, { recursive: true });
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(root, '.sf', 'config.json').fsPath,
    '{"target-org":"tracking@example.com","org-api-version":"67.0"}'
  );
  const source = Utils.joinPath(classes, 'Local.cls');
  await coreFs.fs.promises.writeFile(source.fsPath, 'public class Local {}');
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(classes, 'Local.cls-meta.xml').fsPath,
    '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>'
  );
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: root, name: 'tracking', index: 0 }]
  });
  await coreFs.fs.promises.mkdir(Global.SF_DIR, { recursive: true });
  await coreFs.fs.promises.mkdir(Global.SFDX_DIR, { recursive: true });
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(URI.file(Global.SF_DIR), 'config.json').fsPath,
    '{"target-org":"tracking@example.com","org-api-version":"67.0"}'
  );
  await coreFs.fs.promises.writeFile(Utils.joinPath(URI.file(Global.SFDX_DIR), 'alias.json').fsPath, '{"orgs":{}}');
  assertHome();
  const auth = await AuthInfo.create({
    accessTokenOptions: {
      instanceUrl: 'https://fixture.example',
      accessToken: 'fixture-secret',
      username: 'tracking@example.com',
      orgId,
      isDevHub: false,
      namespacePrefix: '',
      isScratch: true,
      isSandbox: false
    }
  });
  auth.update({ refreshToken: 'fixture-refresh-secret', tracksSource: enabled });
  assertHome();
  await auth.save();
  const runtime = ManagedRuntime.make(graph);
  const connection = await runtime.runPromise(ConnectionService.use(connections => connections.getConnection()));
  // Base tracking reads an already-known capability, rather than resolving it itself.
  await runtime.runPromise(
    OrgChanges.use(changes => changes.update(current => Effect.succeed({ ...current, tracksSource: enabled })))
  );
  return { runtime, connection, service: await runtime.runPromise(SourceTrackingService), root, source };
};
beforeEach(async ({ onTestFinished }) => {
  onTestFinished(await snapshotSfHome(nativeHomedir(), ['tracking@example.com', 'second@example.com']));
  vi.stubEnv('FORCE_MEMFS', 'false');
  vi.stubEnv('ESBUILD_PLATFORM', 'node');
  vi.stubEnv('SF_USE_GENERIC_UNIX_KEYCHAIN', 'true');
  coreFs.setFs(coreFs.getVirtualFs());
  SfProject.clearInstances();
  await StateAggregator.clearInstanceAsync();
  installVscodeFs(coreFs.fs.promises as typeof FsPromises);
  members = [];
  vi.spyOn(Connection, 'create').mockImplementation(options =>
    sdkCreateConnection({ ...options, connectionOptions: { version: '67.0' } })
  );
  vi.spyOn(Connection.prototype, 'retrieveMaxApiVersion').mockResolvedValue('67.0');
  vi.spyOn(Connection.prototype, 'request').mockImplementation(function (this: Connection, options) {
    const url = decodeURIComponent(typeof options === 'string' ? options : options.url).replaceAll('+', ' ');
    const records = url.includes('FROM SourceMember')
      ? members
      : [{ Id: '005000000000001', Username: this.getUsername(), Name: 'Tracking User' }];
    return jsonResponse(Promise.resolve({ totalSize: records.length, done: true, records }));
  });
  vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
  vi.mocked(vscode.workspace.createFileSystemWatcher).mockImplementation(() => ({
    onDidCreate: () => ({ dispose: () => undefined }),
    onDidChange: () => ({ dispose: () => undefined }),
    onDidDelete: () => ({ dispose: () => undefined }),
    dispose: () => undefined,
    ignoreCreateEvents: false,
    ignoreChangeEvents: false,
    ignoreDeleteEvents: false
  }));
  vi.mocked(vscode.workspace.onDidChangeConfiguration).mockImplementation(() => ({ dispose: () => undefined }));
});
afterEach(async () => {
  await StateAggregator.clearInstanceAsync();
  SfProject.clearInstances();
  vi.restoreAllMocks();
  coreFs.setFs(originalFs);
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

it('uses native local/remote status and ComponentSets, preserves flags and durable files', async () => {
  const { runtime, connection, service, root } = await start();
  const create = vi.spyOn(SourceTracking, 'create');
  const localChanges = vi.spyOn(SourceTracking.prototype, 'localChangesAsComponentSet');
  const remoteChanges = vi.spyOn(SourceTracking.prototype, 'remoteNonDeletesAsComponentSet');
  const remove = vi.spyOn(ShadowRepo.prototype, 'delete');
  members = [member('Remote'), member('Deleted', 2, true)];
  try {
    expect(await runtime.runPromise(service.hasTracking())).toBe(true);
    expect(create).not.toHaveBeenCalled();
    const local = await runtime.runPromise(service.getLocalChangesAsComponentSet());
    expect(local).toHaveLength(1);
    expect((await local[0]!.getObject()).Package.types).toContainEqual({ name: 'ApexClass', members: ['Local'] });
    expect(localChanges).toHaveBeenCalledWith(false);
    const remote = await runtime.runPromise(service.getRemoteNonDeletesAsComponentSet({ applyIgnore: true }));
    expect((await remote.getObject()).Package.types).toContainEqual({ name: 'ApexClass', members: ['Remote'] });
    expect(remoteChanges).toHaveBeenCalledWith({ applyIgnore: true });
    expect(
      (await (await runtime.runPromise(service.getRemoteDeletesAsComponentSet())).getObject()).Package.types
    ).toContainEqual({ name: 'ApexClass', members: ['Deleted'] });
    expect(await runtime.runPromise(service.getStatus({ local: true, remote: true }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fullName: 'Local', origin: 'local' }),
        expect.objectContaining({ fullName: 'Remote', origin: 'remote' })
      ])
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({ subscribeSDREvents: false, ignoreConflicts: false });
    const options = create.mock.calls[0]![0];
    assert.ok(typeof options === 'object' && options !== null && 'org' in options && options.org instanceof Org);
    expect(options.org.getConnection()).toBe(connection);
    await runtime.dispose();
    expect(remove).not.toHaveBeenCalled();
    expect(
      String(
        await coreFs.fs.promises.readFile(
          Utils.joinPath(root, '.sf', 'orgs', orgId, 'localSourceTracking', 'config').fsPath
        )
      )
    ).toContain('repositoryformatversion');
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it('keeps disabled/unknown capability updates as no-ops without probing native capability', async () => {
  const { runtime, service } = await start(false);
  const create = vi.spyOn(SourceTracking, 'create');
  try {
    expect(await runtime.runPromise(service.hasTracking())).toBe(false);
    const retrieve = new RetrieveResult(
      {
        success: true,
        fileProperties: [],
        done: true,
        id: '09S000000000001',
        status: RequestStatus.Succeeded,
        zipFile: ''
      },
      new ComponentSet()
    );
    const deploy = new DeployResult(
      { success: true } as ConstructorParameters<typeof DeployResult>[0],
      new ComponentSet()
    );
    await runtime.runPromise(service.maybeUpdateTrackingFromRetrieve(retrieve));
    await runtime.runPromise(service.maybeUpdateTrackingFromDeploy(deploy));
    expect(await runtime.runPromise(service.getLocalChangesAsComponentSet().pipe(Effect.flip))).toMatchObject({
      _tag: 'SourceTrackingNotEnabledError'
    });
    expect(create).not.toHaveBeenCalled();
    await runtime.runPromise(
      OrgChanges.use(changes => changes.update(current => Effect.succeed({ ...current, tracksSource: undefined })))
    );
    const tracks = vi.spyOn(Org.prototype, 'tracksSource');
    expect(await runtime.runPromise(service.hasTracking())).toBe(false);
    expect(tracks).not.toHaveBeenCalled();
  } finally {
    await runtime.dispose();
  }
});

it('does not reuse another org ShadowRepo already cached for the project', async () => {
  const { runtime, service, root } = await start();
  try {
    const project = await SfProject.resolve(root.fsPath);
    const foreign = await ShadowRepo.getInstance({
      orgId: '00D000000000999',
      projectPath: root.fsPath,
      registry: new RegistryAccess(),
      packageDirs: project.getPackageDirectories()
    });
    await foreign.commitChanges({
      deployedFiles: ['force-app/main/default/classes/Local.cls', 'force-app/main/default/classes/Local.cls-meta.xml']
    });
    expect(await runtime.runPromise(service.getStatus({ local: true }))).toContainEqual(
      expect.objectContaining({ fullName: 'Local', type: 'ApexClass', origin: 'local' })
    );
  } finally {
    await runtime.dispose();
  }
});

it('records tracking and invalidates describe; deduplicates observations but observes revision-only changes', async () => {
  const { runtime, connection, service } = await start();
  const listing = vi
    .spyOn(connection.metadata, 'list')
    .mockResolvedValue([{ fullName: 'Remote', type: 'ApexClass' }] as Awaited<
      ReturnType<typeof connection.metadata.list>
    >);
  members = [member('Remote')];
  try {
    const descriptions = await runtime.runPromise(MetadataDescribeService);
    await runtime.runPromise(descriptions.listMetadata('ApexClass'));
    await runtime.runPromise(service.getStatus({ remote: true }));
    const state = await runtime.runPromise(OrgCatalogState);
    expect(Array.from(await runtime.runPromise(state.getTracking(orgId)))).toHaveLength(1);
    await runtime.runPromise(descriptions.listMetadata('ApexClass'));
    expect(listing).toHaveBeenCalledTimes(2);
    await runtime.runPromise(
      Effect.gen(function* () {
        const subscription = yield* OrgMetadataCatalogChangePubSub.pipe(Effect.flatMap(PubSub.subscribe));
        yield* service.getStatus({ remote: true });
        expect(yield* PubSub.remaining(subscription)).toBe(0);
        members = [member('Remote', 2)];
        yield* service.getStatus({ remote: true });
        expect(yield* PubSub.take(subscription)).toMatchObject({
          kind: 'tracking',
          orgId,
          references: [{ xmlName: 'ApexClass', fullName: 'Remote' }]
        });
      }).pipe(Effect.scoped)
    );
  } finally {
    await runtime.dispose();
  }
});

it('serializes local work while allowing independent remote work and sharing tracking creation', async () => {
  const { runtime, service } = await start();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const create = vi.spyOn(SourceTracking, 'create');
  // eslint-disable-next-line vitest/unbound-method -- Invoked with its native receiver below.
  const nativeLocal = SourceTracking.prototype.localChangesAsComponentSet;
  vi.spyOn(SourceTracking.prototype, 'localChangesAsComponentSet').mockImplementationOnce(async function (
    this: SourceTracking,
    byPackageDir
  ) {
    entered.resolve();
    await release.promise;
    return nativeLocal.call(this, byPackageDir);
  });
  const status = vi.spyOn(SourceTracking.prototype, 'getStatus');
  const reading = runtime.runPromise(service.getLocalChangesAsComponentSet());
  try {
    await entered.promise;
    const waiting = runtime.runPromise(service.getStatus({ local: true }));
    await runtime.runPromise(service.getStatus({ remote: true }));
    expect(status).toHaveBeenCalledExactlyOnceWith({ local: false, remote: true });
    expect(create).toHaveBeenCalledTimes(1);
    release.resolve();
    await reading;
    expect(await waiting).toContainEqual(expect.objectContaining({ fullName: 'Local', origin: 'local' }));
  } finally {
    release.resolve();
    await reading;
    await runtime.dispose();
  }
});

it('reuses tracking for the same org after credential invalidation, replaces it for a different org', async () => {
  const { runtime, service, root, source } = await start();
  const create = vi.spyOn(SourceTracking, 'create');
  try {
    const components = ComponentSet.fromSource(source.fsPath);
    await runtime.runPromise(
      service.maybeUpdateTrackingFromRetrieve(
        new RetrieveResult(
          {
            success: true,
            fileProperties: [],
            done: true,
            id: '09S000000000001',
            status: RequestStatus.Succeeded,
            zipFile: ''
          },
          components,
          components
        ),
        orgId
      )
    );
    expect(await runtime.runPromise(service.getStatus({ local: true }))).toEqual([]);
    await runtime.runPromise(ConnectionService.use(connections => connections.invalidateCachedConnections()));
    await runtime.runPromise(service.getStatus({ local: true }));
    expect(create).toHaveBeenCalledTimes(1);

    const secondOrgId = Schema.decodeUnknownSync(OrgId)('00D000000000998');
    const home = Utils.joinPath(root, 'home').fsPath;
    assertSdkHome(home);
    const auth = await AuthInfo.create({
      accessTokenOptions: {
        instanceUrl: 'https://fixture.example',
        accessToken: 'second-secret',
        username: 'second@example.com',
        orgId: secondOrgId
      }
    });
    auth.update({ refreshToken: 'second-refresh', tracksSource: true });
    assertSdkHome(home);
    await auth.save();
    await coreFs.fs.promises.writeFile(
      Utils.joinPath(root, '.sf', 'config.json').fsPath,
      '{"target-org":"second@example.com","org-api-version":"67.0"}'
    );
    await runtime.runPromise(ConfigService.use(config => config.invalidateConfigAggregator()));
    await runtime.runPromise(ConnectionService.use(connections => connections.getConnection()));
    await runtime.runPromise(
      TargetOrgRef.use(ref =>
        SubscriptionRef.changes(ref).pipe(
          Stream.filter(org => org.orgId === secondOrgId && org.tracksSource === true),
          Stream.runHead,
          Effect.timeout(Duration.seconds(5))
        )
      )
    );
    expect(await runtime.runPromise(service.getStatus({ local: true }))).toContainEqual(
      expect.objectContaining({ fullName: 'Local', type: 'ApexClass', origin: 'local' })
    );
    expect(create).toHaveBeenCalledTimes(2);
  } finally {
    await runtime.dispose();
  }
}, 20_000);

it('acknowledges missing-local remote deletes through native tracking and exposes synthetic deleted responses', async () => {
  const { runtime, service } = await start();
  members = [member('Missing', 1, true), member('Remote', 2)];
  const update = vi.spyOn(SourceTracking.prototype, 'updateRemoteTracking');
  try {
    const result = await runtime.runPromise(service.maybeApplyRemoteDeletesToLocal());
    expect(result.fileResponsesFromDelete).toContainEqual({
      type: 'ApexClass',
      fullName: 'Missing',
      state: ComponentStatus.Deleted,
      filePath: ''
    });
    expect(update).toHaveBeenCalledWith(
      [{ type: 'ApexClass', fullName: 'Missing', state: ComponentStatus.Deleted }],
      true
    );
    expect((await runtime.runPromise(service.getRemoteDeletesAsComponentSet())).size).toBe(0);
    expect(await runtime.runPromise(service.resetRemoteTracking())).toBe(2);
  } finally {
    await runtime.dispose();
  }
});

it('uses native conflicts, checks expected org, and preserves the conflict channel/error contract', async () => {
  const { runtime, service } = await start();
  members = [member('Local')];
  const conflicts = vi.spyOn(SourceTracking.prototype, 'getConflicts');
  try {
    expect(
      await runtime.runPromise(
        service.getConflicts(Schema.decodeUnknownSync(OrgId)('00D000000000999')).pipe(Effect.flip)
      )
    ).toMatchObject({ _tag: 'InactiveOrgOperationError' });
    expect(conflicts).not.toHaveBeenCalled();
    expect(await runtime.runPromise(service.getConflicts(orgId))).toContainEqual(
      expect.objectContaining({ name: 'Local', type: 'ApexClass' })
    );
    expect(await runtime.runPromise(service.checkConflicts(orgId).pipe(Effect.flip))).toMatchObject({
      _tag: 'SourceTrackingConflictError',
      conflicts: expect.arrayContaining([expect.stringContaining('ApexClass:Local')])
    });
    expect(vi.mocked(vscode.window.createOutputChannel).mock.results[0]?.value.appendLine).toHaveBeenCalledWith(
      expect.stringContaining('Conflicts detected')
    );
  } finally {
    await runtime.dispose();
  }
});

it('passes real retrieve/deploy results to STL and updates native local and remote tracking', async () => {
  const { runtime, service, source } = await start();
  members = [member('Local')];
  const retrieveUpdate = vi.spyOn(SourceTracking.prototype, 'updateTrackingFromRetrieve');
  const deployUpdate = vi.spyOn(SourceTracking.prototype, 'updateTrackingFromDeploy');
  try {
    const components = ComponentSet.fromSource(source.fsPath);
    await runtime.runPromise(service.getStatus({ local: true, remote: true }));
    const retrieve = new RetrieveResult(
      {
        success: true,
        fileProperties: [],
        done: true,
        id: '09S000000000001',
        status: RequestStatus.Succeeded,
        zipFile: ''
      },
      components,
      components
    );
    await runtime.runPromise(service.maybeUpdateTrackingFromRetrieve(retrieve, orgId));
    expect(retrieveUpdate).toHaveBeenCalledWith(retrieve);
    expect(await runtime.runPromise(service.getStatus({ local: true, remote: true }))).toEqual([]);
    await coreFs.fs.promises.writeFile(source.fsPath, 'public class Local { /* deployed */ }');
    members = [member('Local', 2)];
    const deploy = new DeployResult(
      {
        success: true,
        details: {
          componentSuccesses: [
            {
              fullName: 'Local',
              componentType: 'ApexClass',
              fileName: source.fsPath,
              success: true,
              changed: true,
              created: false,
              deleted: false
            }
          ]
        }
      } as ConstructorParameters<typeof DeployResult>[0],
      components
    );
    const captured = await runtime.runPromise(MetadataOperationOrg.use(org => org.capture()));
    const updates = await runtime.runPromise(SourceTrackingResultUpdates);
    await runtime.runPromise(updates.maybeUpdateTrackingFromDeploy(deploy, captured));
    expect(deployUpdate).toHaveBeenCalledWith(deploy);
    expect(await runtime.runPromise(service.getStatus({ local: true, remote: true }))).toEqual([]);
  } finally {
    await runtime.dispose();
  }
});

it('acknowledges only successful components from a partial retrieve, leaving failed remote changes pending', async () => {
  const { runtime, service, source } = await start();
  members = [member('Local'), member('Missing')];
  try {
    await runtime.runPromise(service.getStatus({ local: true, remote: true }));
    const components = ComponentSet.fromSource(source.fsPath);
    const retrieve = new RetrieveResult(
      {
        success: true,
        fileProperties: [],
        done: true,
        id: '09S000000000001',
        status: RequestStatus.SucceededPartial,
        zipFile: '',
        messages: [
          { fileName: 'unpackaged/package.xml', problem: "Entity of type 'ApexClass' named 'Missing' cannot be found" }
        ]
      },
      components,
      components
    );
    expect(retrieve.getFileResponses()).toContainEqual(
      expect.objectContaining({ fullName: 'Missing', state: ComponentStatus.Failed })
    );
    const captured = await runtime.runPromise(MetadataOperationOrg.use(org => org.capture()));
    const updates = await runtime.runPromise(SourceTrackingResultUpdates);
    await runtime.runPromise(updates.maybeUpdateTrackingFromRetrieve(retrieve, captured));
    expect(await runtime.runPromise(service.getStatus({ local: true, remote: true }))).toEqual([
      expect.objectContaining({ fullName: 'Missing', type: 'ApexClass', origin: 'remote' })
    ]);
  } finally {
    await runtime.dispose();
  }
});
