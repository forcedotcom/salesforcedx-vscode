/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { AuthInfo, Connection, Global, SfProject, StateAggregator } from '@salesforce/core';
import coreFs from '@salesforce/core/fs';
import { ComponentSet, MetadataApiRetrieve } from '@salesforce/source-deploy-retrieve';
import {
  ActiveMetadataOperationRef,
  ComponentSetService,
  ConnectionService,
  MetadataRetrieveError,
  MetadataRetrieveService,
  OrgId
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import assert from 'node:assert/strict';
import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { catalogReaderLayers } from '../../../src/catalogLayers.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { OrgCatalogState } from '../../../src/orgCatalog/orgCatalogState.js';
import { OrgCatalogRemoteRetrieve } from '../../../src/orgCatalog/orgCatalogRemoteRetrieve.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { nativeHomedir, snapshotSfHome } from '../support/fixtureHome.mjs';
import { isolateSdkHome } from '../support/isolateSdkHome.js';
import { installVscodeFs } from '../support/vscodeFs.js';

const originalFs = coreFs.fs;
const sdkCreateConnection = Connection.create.bind(Connection);
const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const directories: string[] = [];
// Metadata API ZIP: unpackaged/classes/Remote.cls, its descriptor, and package.xml (API 67.0).
const metadataZip =
  'UEsDBBQAAAAIAAAAXl1Bt1XwGAAAABYAAAAdAAAAdW5wYWNrYWdlZC9jbGFzc2VzL1JlbW90ZS5jbHMrKE3KyUxWSM5JLC5WCErNzS9JVaiuBQBQSwMEFAAAAAgAAABeXS43Yz1jAAAAewAAACYAAAB1bnBhY2thZ2VkL2NsYXNzZXMvUmVtb3RlLmNscy1tZXRhLnhtbE3NwQmAMAxA0VXEAZoioiCxIO7gPdSIBWuLieL4XkQ8/nf5OGS+x41Eijtuu/Tlqpo7AEmUjSzp8Gx8ilBZ24CtIbLSTEqlQ8ph4kNC2l3TGovwAxQlPcUNXsPFCG8ifD/3AFBLAwQUAAAACAAAAF5dS7BNbnYAAACYAAAAFgAAAHVucGFja2FnZWQvcGFja2FnZS54bWw1zm0KwkAMRdGtSBcwGUQqSAyIGxB3EMf4gc1kaILU3SvS/jxwHzw8cXnxXVaTDtX33SOi7QDcuCW/2VgkFVNY59xD3oBK8JWDO8L4NHFCFb3I6HQWtRCExVhZhQ5NpuPA7gh/I8yz9695WqV+mzLCIoT5Dn0BUEsBAhQDFAAAAAgAAABeXUG3VfAYAAAAFgAAAB0AAAAAAAAAAAAAAIABAAAAAHVucGFja2FnZWQvY2xhc3Nlcy9SZW1vdGUuY2xzUEsBAhQDFAAAAAgAAABeXS43Yz1jAAAAewAAACYAAAAAAAAAAAAAAIABUwAAAHVucGFja2FnZWQvY2xhc3Nlcy9SZW1vdGUuY2xzLW1ldGEueG1sUEsBAhQDFAAAAAgAAABeXUuwTW52AAAAmAAAABYAAAAAAAAAAAAAAIAB+gAAAHVucGFja2FnZWQvcGFja2FnZS54bWxQSwUGAAAAAAMAAwDjAAAApAEAAAAA';
const binaryMetadataZip =
  'UEsDBBQAAAAIAAAAXl15gOphCAAAAAYAAAAoAAAAdW5wYWNrYWdlZC9zdGF0aWNyZXNvdXJjZXMvQmxvYi5yZXNvdXJjZWP438DAyAQAUEsDBBQAAAAIAAAAXl25MvtsegAAAKcAAAAxAAAAdW5wYWNrYWdlZC9zdGF0aWNyZXNvdXJjZXMvQmxvYi5yZXNvdXJjZS1tZXRhLnhtbFWOwQrCMBBEf0V6txtEPEjMxR+Q6g+s60oLSTYkU9C/N0d7G2beMOPvYCwyabO1iu4+KeZ2GWagnImacRnb23oyiiU6OHcid6Sk4BeDh+CFZdarZVSL4bY+4yKeNqaXLjTj8S0auJRO9EnLZALFvqEqp975ozxtb4UfUEsDBBQAAAAIAAAAXl3+6OwVeQAAAJsAAAAWAAAAdW5wYWNrYWdlZC9wYWNrYWdlLnhtbDWOUQrCQAxEryI9wGYRqSAxH55A6gnSNWqxu1maKHp7i7Sfb5g3DJ45Pfkum08eix2bh3s9AJhyDXbTKUlImmEbYwtxB1mcr+zcEPq3ihFmyb1MRqdRe4SVsHAWujj7kDoxfc1DCP8QYTHfc3HQQu0+RISVEJZH9ANQSwECFAMUAAAACAAAAF5deYDqYQgAAAAGAAAAKAAAAAAAAAAAAAAAgAEAAAAAdW5wYWNrYWdlZC9zdGF0aWNyZXNvdXJjZXMvQmxvYi5yZXNvdXJjZVBLAQIUAxQAAAAIAAAAXl25MvtsegAAAKcAAAAxAAAAAAAAAAAAAACAAU4AAAB1bnBhY2thZ2VkL3N0YXRpY3Jlc291cmNlcy9CbG9iLnJlc291cmNlLW1ldGEueG1sUEsBAhQDFAAAAAgAAABeXf7o7BV5AAAAmwAAABYAAAAAAAAAAAAAAIABFwEAAHVucGFja2FnZWQvcGFja2FnZS54bWxQSwUGAAAAAAMAAwD5AAAAxAEAAAAA';
let cancelListener: (() => void) | undefined;
let listenerDisposals = 0;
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
const readRemoteFromOutput = async (output: URI): Promise<string> => {
  // SDR's native directory conversion creates a metadataPackage_* child; do not replace that behavior in a fake.
  const files = await coreFs.fs.promises.readdir(output.fsPath, { recursive: true });
  const source = files.find(file => file.endsWith('Remote.cls'));
  assert.ok(source, 'native extraction must produce a source file beneath the requested output');
  return String(await coreFs.fs.promises.readFile(join(output.fsPath, source)));
};
const prepareWorkspace = async () => {
  const directory = await mkdtemp(`${process.env.RUNNER_TEMP ?? tmpdir()}/v4-retrieve-`);
  directories.push(directory);
  const root = URI.file(directory);
  const assertHome = isolateSdkHome(join(root.fsPath, 'home'));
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
    '{"target-org":"retrieve@example.com","org-api-version":"67.0"}'
  );
  const source = Utils.joinPath(classes, 'Remote.cls');
  await coreFs.fs.promises.writeFile(source.fsPath, 'public class Remote {}');
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(classes, 'Remote.cls-meta.xml').fsPath,
    '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>'
  );
  await coreFs.fs.promises.writeFile(source.fsPath, 'public class Remote { /* local */ }');
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: root, name: 'retrieve', index: 0 }]
  });
  // Real connection watchers acknowledge registration against fixture-owned global paths.
  await coreFs.fs.promises.mkdir(Global.SF_DIR, { recursive: true });
  await coreFs.fs.promises.mkdir(Global.SFDX_DIR, { recursive: true });
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(URI.file(Global.SF_DIR), 'config.json').fsPath,
    '{"target-org":"retrieve@example.com","org-api-version":"67.0"}'
  );
  await coreFs.fs.promises.writeFile(Utils.joinPath(URI.file(Global.SFDX_DIR), 'alias.json').fsPath, '{"orgs":{}}');
  assertHome();
  const auth = await AuthInfo.create({
    accessTokenOptions: {
      instanceUrl: 'https://fixture.example',
      accessToken: 'fixture-secret',
      username: 'retrieve@example.com',
      orgId,
      isDevHub: false,
      namespacePrefix: '',
      isScratch: false,
      isSandbox: false
    }
  });
  auth.update({ refreshToken: 'fixture-refresh-secret', tracksSource: false });
  assertHome();
  await auth.save();
  const output = Utils.joinPath(
    root,
    '.sf',
    'orgs',
    orgId,
    'remoteMetadata',
    'catalog-staging',
    'retrieve.__staging__'
  );
  return { root, output, source };
};
let workspace: Awaited<ReturnType<typeof prepareWorkspace>>;

const start = Effect.gen(function* () {
  const connection = yield* ConnectionService.use(connections => connections.getConnection());
  const service = yield* MetadataRetrieveService;
  const componentSet = yield* service.buildComponentSet([{ type: 'ApexClass', fullName: 'Remote' }]);
  const components = yield* ComponentSetService.use(componentService =>
    componentService.ensureNonEmptyComponentSet(componentSet)
  );
  const response = {
    id: '09S000000000001',
    done: true,
    success: true,
    status: 'Succeeded',
    zipFile: metadataZip,
    fileProperties: [
      {
        fullName: 'Remote',
        type: 'ApexClass',
        fileName: 'unpackaged/classes/Remote.cls',
        lastModifiedDate: '2026-10-30T00:00:00.000Z'
      }
    ]
  } as Awaited<ReturnType<typeof connection.metadata.checkRetrieveStatus>>;
  vi.spyOn(connection.metadata, 'retrieve').mockResolvedValue({ id: response.id, done: false, state: 'InProgress' });
  vi.spyOn(connection.metadata, 'checkRetrieveStatus').mockResolvedValue(response);
  return { ...workspace, connection, service, components, response };
});
beforeEach(async ({ onTestFinished }) => {
  onTestFinished(await snapshotSfHome(nativeHomedir(), ['retrieve@example.com']));
  vi.stubEnv('FORCE_MEMFS', 'false');
  vi.stubEnv('ESBUILD_PLATFORM', 'node');
  vi.stubEnv('SF_USE_GENERIC_UNIX_KEYCHAIN', 'true');
  coreFs.setFs(coreFs.getVirtualFs());
  SfProject.clearInstances();
  await StateAggregator.clearInstanceAsync();
  // FORCE_MEMFS=false selects actual Node operations; the SDK's VirtualFs declaration erases some overloads.
  installVscodeFs(coreFs.fs.promises as typeof FsPromises);
  cancelListener = undefined;
  listenerDisposals = 0;
  const settings: Record<string, unknown> = {
    instanceUrl: 'https://fixture.example',
    accessToken: 'fixture-secret',
    apiVersion: '67.0',
    sessionContext: {
      username: 'retrieve@example.com',
      orgId,
      userId: '005000000000001',
      namespacePrefix: '',
      isDevHub: false,
      isScratch: false,
      isSandbox: false
    }
  };
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    get: (key: string) => settings[key],
    update: vi.fn()
  } as unknown as vscode.WorkspaceConfiguration);
  vi.spyOn(Connection, 'create').mockImplementation(options =>
    sdkCreateConnection({ ...options, connectionOptions: { version: '67.0' } })
  );
  vi.spyOn(Connection.prototype, 'retrieveMaxApiVersion').mockResolvedValue('67.0');
  vi.spyOn(Connection.prototype, 'request').mockImplementation(function (this: Connection) {
    return jsonResponse(
      Promise.resolve({ totalSize: 1, done: true, records: [{ Id: '005000000000001', Username: this.getUsername() }] })
    );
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
  vi.mocked(vscode.window.withProgress).mockImplementation((_options, task) =>
    Promise.resolve(
      task(
        { report: () => undefined },
        {
          isCancellationRequested: false,
          onCancellationRequested: listener => {
            cancelListener = () => {
              listener(undefined);
            };
            return {
              dispose: () => {
                cancelListener = undefined;
                listenerDisposals++;
              }
            };
          }
        }
      )
    )
  );
  workspace = await prepareWorkspace();
});
afterEach(async () => {
  await StateAggregator.clearInstanceAsync();
  SfProject.clearInstances();
  vi.restoreAllMocks();
  coreFs.setFs(originalFs);
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect(
    'runs native SDK nonmerge retrieve/extraction, records evidence, preserves workspace source, and disposes the progress listener',
    ({ expect }) =>
      Effect.gen(function* () {
        const { service, components, output, source } = yield* start;
        const result = yield* service.retrieveComponentSetToDirectory(components, output, { expectedOrgId: orgId });
        expect(result.components).toBeInstanceOf(ComponentSet);
        expect(yield* Effect.promise(() => readRemoteFromOutput(output))).toBe('public class Remote {}');
        expect(String(yield* Effect.promise(() => coreFs.fs.promises.readFile(source.fsPath)))).toBe(
          'public class Remote { /* local */ }'
        );
        expect(result.getFileResponses().map(response => response.fullName)).toContain('Remote');
        const state = yield* OrgCatalogState;
        expect((yield* state.getInventory(orgId, 'ApexClass'))?.componentIdentityOrder).toHaveLength(1);
        expect(yield* ActiveMetadataOperationRef.pipe(Effect.flatMap(SubscriptionRef.get))).toBe(0);
        expect(listenerDisposals).toBe(1);
        expect(cancelListener).toBeUndefined();
      })
  );

  effectTest.effect(
    'materializes native binary metadata into an org/revision shadow without text decoding or leftover staging',
    ({ expect }) =>
      Effect.gen(function* () {
        const { connection, source, root } = yield* start;
        vi.mocked(connection.metadata.checkRetrieveStatus).mockResolvedValue({
          id: '09S000000000001',
          done: true,
          success: true,
          status: 'Succeeded',
          zipFile: binaryMetadataZip,
          fileProperties: [
            {
              fullName: 'Blob',
              type: 'StaticResource',
              fileName: 'unpackaged/staticresources/Blob.resource',
              lastModifiedDate: '2026-10-30T00:00:00.000Z'
            }
          ]
        } as Awaited<ReturnType<typeof connection.metadata.checkRetrieveStatus>>);
        const remote = yield* OrgCatalogRemoteRetrieve;
        const artifacts = yield* remote.materializeRetrievedComponents(orgId, [
          { reference: { xmlName: 'StaticResource', fullName: 'Blob' } }
        ]);
        expect(artifacts).toHaveLength(1);
        const artifact = artifacts[0]!.artifact;
        expect(artifact.primaryUri.path).toContain('/metadata-shadow/StaticResource/Blob/revisions/');
        expect(
          Buffer.from(yield* Effect.promise(() => coreFs.fs.promises.readFile(artifact.primaryUri.fsPath)))
        ).toEqual(Buffer.from([0, 255, 128, 0, 1, 2]));
        expect(artifact.remoteLastModifiedDate).toBe('2026-10-30T00:00:00.000Z');
        expect(artifact.fileUris.some(uri => uri.path.endsWith('Blob.resource-meta.xml'))).toBe(true);
        expect(String(yield* Effect.promise(() => coreFs.fs.promises.readFile(source.fsPath)))).toBe(
          'public class Remote { /* local */ }'
        );
        const stagingRoot = Utils.joinPath(root, '.sf', 'orgs', orgId, 'remoteMetadata', 'catalog-staging');
        const staged = yield* Effect.promise(() => coreFs.fs.promises.readdir(stagingRoot.fsPath, { recursive: true }));
        expect(staged.some(name => name.endsWith('.__staging__'))).toBe(false);
      })
  );

  effectTest.effect('excludes an SDR-reported parent directory from a staged artifact', ({ expect }) =>
    Effect.gen(function* () {
      const { connection } = yield* start;
      let injectedDirectory: string | undefined;
      // eslint-disable-next-line vitest/unbound-method -- Invoked below with .call(this), preserving the ComponentSet receiver.
      const original = ComponentSet.prototype.getComponentFilenamesByNameAndType;
      vi.spyOn(ComponentSet.prototype, 'getComponentFilenamesByNameAndType').mockImplementation(function (
        this: ComponentSet,
        member
      ) {
        const paths = original.call(this, member);
        expect(paths).not.toHaveLength(0);
        injectedDirectory = dirname(paths[0]!);
        return [...paths, injectedDirectory];
      });
      vi.mocked(connection.metadata.checkRetrieveStatus).mockResolvedValue({
        id: '09S000000000001',
        done: true,
        success: true,
        status: 'Succeeded',
        zipFile: binaryMetadataZip,
        fileProperties: [
          {
            fullName: 'Blob',
            type: 'StaticResource',
            fileName: 'unpackaged/staticresources/Blob.resource',
            lastModifiedDate: '2026-10-30T00:00:00.000Z'
          }
        ]
      } as Awaited<ReturnType<typeof connection.metadata.checkRetrieveStatus>>);
      const remote = yield* OrgCatalogRemoteRetrieve;
      const artifacts = yield* remote.materializeRetrievedComponents(orgId, [
        { reference: { xmlName: 'StaticResource', fullName: 'Blob' } }
      ]);
      expect(artifacts).toHaveLength(1);
      expect(injectedDirectory).toBeDefined();
      expect(artifacts[0]!.artifact.fileUris).toHaveLength(2);
      expect(artifacts[0]!.artifact.fileUris.map(uri => uri.path)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/Blob\.bin$/),
          expect.stringMatching(/Blob\.resource-meta\.xml$/)
        ])
      );
      const staged = yield* Effect.forEach(
        artifacts[0]!.artifact.fileUris,
        uri => Effect.promise(() => coreFs.fs.promises.stat(uri.fsPath)),
        { concurrency: 'unbounded' }
      );
      expect(staged.every(stat => stat.isFile())).toBe(true);
    })
  );

  effectTest.effect(
    'interrupts retrieval and calls cancel immediately when UI cancellation arrives during native start',
    ({ expect }) =>
      Effect.gen(function* () {
        const { service, components, output } = yield* start;
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const polled = Promise.withResolvers<void>();
        // eslint-disable-next-line vitest/unbound-method -- Invoked below with .call(this), preserving each native SDK operation's receiver.
        const nativeStart = MetadataApiRetrieve.prototype.start;
        vi.spyOn(MetadataApiRetrieve.prototype, 'start').mockImplementationOnce(async function (
          this: MetadataApiRetrieve
        ) {
          entered.resolve();
          await release.promise;
          return nativeStart.call(this);
        });
        const cancel = vi.spyOn(MetadataApiRetrieve.prototype, 'cancel');
        // eslint-disable-next-line vitest/unbound-method -- Invoked below with .apply(this), preserving the native operation's receiver.
        const nativePoll = MetadataApiRetrieve.prototype.pollStatus;
        vi.spyOn(MetadataApiRetrieve.prototype, 'pollStatus').mockImplementationOnce(function (
          this: MetadataApiRetrieve,
          ...args
        ) {
          return nativePoll.apply(this, args).finally(polled.resolve);
        });
        const reading = yield* service
          .retrieveComponentSetToDirectory(components, output)
          .pipe(Effect.flip, Effect.forkScoped);
        yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
        yield* Effect.promise(() => entered.promise).pipe(
          Effect.raceFirst(
            Fiber.join(reading).pipe(
              Effect.andThen(
                Effect.die(new assert.AssertionError({ message: 'Retrieve ended before the pending native start' }))
              )
            )
          )
        );
        // Retrieve does not await its non-abortable start/poll promise. Settle it before deleting the fixture.
        yield* Effect.addFinalizer(() =>
          Effect.sync(release.resolve).pipe(Effect.andThen(Effect.promise(() => polled.promise)))
        );
        cancelListener?.();
        expect(yield* Fiber.join(reading)).toMatchObject({ _tag: 'UserCancellationError' });
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(listenerDisposals).toBe(1);
        expect(cancelListener).toBeUndefined();
      })
  );

  effectTest.effect.each(['ui', 'cancel'] as const)(
    '%s awaits retrieve cancel() but does not await native polling',
    (action, { expect }) =>
      Effect.gen(function* () {
        const { connection, service, components, output, response } = yield* start;
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<typeof response>();
        vi.mocked(connection.metadata.checkRetrieveStatus).mockImplementationOnce(() => {
          entered.resolve();
          return release.promise;
        });
        const polled = Promise.withResolvers<void>();
        // eslint-disable-next-line vitest/unbound-method -- Invoked below with .apply(this), preserving the native operation's receiver.
        const nativePoll = MetadataApiRetrieve.prototype.pollStatus;
        vi.spyOn(MetadataApiRetrieve.prototype, 'pollStatus').mockImplementationOnce(function (
          this: MetadataApiRetrieve,
          ...args
        ) {
          return nativePoll.apply(this, args).finally(polled.resolve);
        });
        const cancelEntered = Promise.withResolvers<void>();
        const cancelRelease = Promise.withResolvers<void>();
        // eslint-disable-next-line vitest/unbound-method -- Invoked below with .call(this), preserving the native operation's receiver.
        const nativeCancel = MetadataApiRetrieve.prototype.cancel;
        vi.spyOn(MetadataApiRetrieve.prototype, 'cancel').mockImplementationOnce(async function (
          this: MetadataApiRetrieve
        ) {
          cancelEntered.resolve();
          await cancelRelease.promise;
          return nativeCancel.call(this);
        });
        const active = yield* ActiveMetadataOperationRef;
        const reading = yield* service.retrieveComponentSetToDirectory(components, output).pipe(Effect.forkScoped);
        yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve(response)));
        yield* Effect.promise(() => entered.promise).pipe(
          Effect.raceFirst(
            Fiber.await(reading).pipe(
              Effect.andThen(
                Effect.die(new assert.AssertionError({ message: 'Retrieve ended before the pending status response' }))
              )
            )
          )
        );
        const stop =
          action === 'cancel'
            ? Fiber.interrupt(reading)
            : Effect.sync(() => cancelListener?.()).pipe(Effect.andThen(Fiber.await(reading)), Effect.asVoid);
        const stopped = vi.fn<() => void>();
        const stopping = yield* stop.pipe(
          Effect.tap(() => Effect.sync(stopped)),
          Effect.forkScoped
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            release.resolve(response);
            cancelRelease.resolve();
          }).pipe(Effect.andThen(Effect.promise(() => polled.promise)))
        );
        yield* Effect.promise(() => cancelEntered.promise);
        expect(stopped).not.toHaveBeenCalled();
        cancelRelease.resolve();
        yield* Fiber.join(stopping);
        const exit = yield* Fiber.await(reading);
        expect(Exit.isFailure(exit)).toBe(true);
        if (action === 'ui')
          expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
            { _tag: 'Fail', error: { _tag: 'UserCancellationError' } }
          ]);
        expect(yield* SubscriptionRef.get(active)).toBe(0);
        expect(listenerDisposals).toBe(1);
        expect(cancelListener).toBeUndefined();
      })
  );

  effectTest.effect.each(['retrieve', 'checkRetrieveStatus'] as const)(
    'preserves the native SDK %s failure',
    (method, { expect }) =>
      Effect.gen(function* () {
        const { connection, service, components, output } = yield* start;
        const failure = new Error('native retrieve failed');
        vi.mocked(connection.metadata[method]).mockRejectedValue(failure);
        const error = yield* service.retrieveComponentSetToDirectory(components, output).pipe(Effect.flip);
        expect(error).toBeInstanceOf(MetadataRetrieveError);
        expect('cause' in error ? error.cause : undefined).toMatchObject(
          method === 'retrieve' ? failure : { name: 'MetadataTransferError' }
        );
        expect(listenerDisposals).toBe(1);
        expect(cancelListener).toBeUndefined();
      })
  );
});
