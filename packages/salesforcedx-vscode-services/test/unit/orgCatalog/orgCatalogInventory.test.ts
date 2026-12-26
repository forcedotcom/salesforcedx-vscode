/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { AuthInfo, Connection, Global, SfProject, StateAggregator } from '@salesforce/core';
import coreFs from '@salesforce/core/fs';
import {
  ActiveMetadataOperationRef,
  AliasService,
  CliId,
  ConfigService,
  ConnectionService,
  FileChangePubSub,
  MetadataChangeNotificationService,
  MetadataDescribeService,
  NoTargetOrgConfiguredError,
  OrgId,
  OrgMetadataCatalog,
  OrgMetadataCatalogChangePubSub,
  ProjectService,
  publicServiceKeys,
  type SalesforceVSCodeServicesApiV2,
  type DescribeSObjectResult
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import assert from 'node:assert/strict';
import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setImmediate } from 'node:timers/promises';
import { test } from 'vitest';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { catalogLayers, catalogProviderLayers } from '../../../src/catalogLayers.js';
import { createCatalogRuntime } from '../../../src/catalogRuntime.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { MetadataOperationMessages } from '../../../src/core/metadataOperationMessages.js';
import { MediaDescriptions } from '../../../src/vscode/mediaDescriptions.js';
import { PromptMessages } from '../../../src/vscode/prompts/promptMessages.js';
import { TemplateMessages } from '../../../src/core/templateMessages.js';
import { OrgCatalogInventory } from '../../../src/orgCatalog/orgCatalogInventory.js';
import { OrgCatalogDocuments } from '../../../src/orgCatalog/orgCatalogDocuments.js';
import { findInventoryComponent } from '../../../src/orgCatalog/orgCatalogKeys.js';
import { OrgCatalogMessages } from '../../../src/orgCatalog/orgCatalogMessages.js';
import { mergeInventory, projectChildren } from '../../../src/orgCatalog/orgCatalogProjection.js';
import { OrgCatalogState } from '../../../src/orgCatalog/orgCatalogState.js';
import { OrgCatalogTreeProjection } from '../../../src/orgCatalog/orgCatalogTreeProjection.js';
import { OrgCatalogWorkspace } from '../../../src/orgCatalog/orgCatalogWorkspace.js';
import { OrgChanges } from '../../../src/core/defaultOrgRef.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import {
  disposeServicesRuntime,
  getServicesRuntime,
  isServicesRuntimeReady,
  setServicesRuntime
} from '../../../src/servicesRuntime';
import { nativeHomedir, snapshotSfHome } from '../support/fixtureHome.mjs';
import { isolateSdkHome } from '../support/isolateSdkHome.js';
import { installVscodeFs } from '../support/vscodeFs.js';

const originalFs = coreFs.fs;
const sdkCreateConnection = Connection.create.bind(Connection);
const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
let root: URI;
let registrationDisposals: number;
const messages = {
  documentOpenFailed: (error: string) => `Could not load org metadata source: ${error}`,
  workspaceMissingContent: (type: string, xml: string, content: string) =>
    `Missing ${type} content: ${xml} → ${content}`,
  workspaceScanFailed: (type: string, error: string) => `Cannot scan ${type}: ${error}`
};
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
const hostLayers = Layer.mergeAll(
  host,
  Layer.succeed(MediaDescriptions, icon => `Description: ${icon}`),
  Layer.succeed(PromptMessages, {
    overwriteConfirmation: path => `Overwrite ${path}?`,
    overwriteButton: 'Overwrite',
    chooseDifferentFolder: 'Choose a different folder',
    selectFolder: 'Select Folder'
  }),
  Layer.succeed(OrgCatalogMessages, messages),
  Layer.succeed(TemplateMessages, {
    extensionUnavailable: 'Extension context not available',
    manifestLoadFailed: cause => `Manifest load failed: ${cause}`,
    manifestParseFailed: 'Manifest parse failed',
    fileCopyFailed: (path, cause) => `File copy failed: ${path} ${cause}`,
    missingSourceApiVersion: 'sourceApiVersion is not defined'
  }),
  Layer.succeed(MetadataOperationMessages, {
    deploying: count => `Deploying ${count} component${count === 1 ? '' : 's'}`,
    deleting: count => `Deleting ${count} component${count === 1 ? '' : 's'}`
  }),
  Layer.succeed(WebFileSystemProvider, { get: () => undefined })
);
const graph = catalogLayers.pipe(Layer.provide(hostLayers));
const providerGraph = catalogProviderLayers.pipe(Layer.provide(hostLayers));
const jsonResponse = <T>(promise: Promise<T>) =>
  Object.assign(promise, {
    stream: () => {
      throw new Error('JSON fixture only');
    }
  });
const selectConnection = ConnectionService.use(service => service.getConnection());
const selectProviderConnection = Effect.gen(function* () {
  const changes = yield* OrgChanges;
  const before = yield* changes.snapshot;
  const subscription = yield* OrgMetadataCatalogChangePubSub.pipe(Effect.flatMap(PubSub.subscribe));
  const connection = yield* selectConnection;
  const after = yield* changes.snapshot;
  if (after.orgId !== before.orgId)
    yield* PubSub.take(subscription).pipe(
      Effect.repeat({ while: event => event.kind !== 'org' || event.orgId !== after.orgId })
    );
  return connection;
}).pipe(Effect.scoped);
const providerToken: vscode.CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => undefined })
};
const registeredProvider = () => {
  const registration = vi.mocked(vscode.workspace.registerTextDocumentContentProvider).mock.calls.at(-1);
  assert.ok(registration);
  expect(registration[0]).toBe('sf-org-metadata');
  return registration[1];
};
const installApexReader = (connection: Connection) => {
  vi.spyOn(connection.metadata, 'list').mockResolvedValue([
    { type: 'ApexClass', fullName: 'Remote', lastModifiedDate: '2026-10-30T00:00:00.000Z' }
  ] as Awaited<ReturnType<typeof connection.metadata.list>>);
  vi.spyOn(connection, 'request').mockImplementation(function (this: Connection, options) {
    const url = decodeURIComponent(typeof options === 'string' ? options : options.url).replaceAll('+', ' ');
    return url.includes('FROM ApexClass')
      ? jsonResponse(Promise.resolve({ totalSize: 1, done: true, records: [{ Body: 'public class Remote {}' }] }))
      : jsonResponse(
          Promise.resolve({
            totalSize: 1,
            done: true,
            records: [{ Id: '005000000000001', Username: this.getUsername() }]
          })
        );
  });
};
beforeEach(async ({ onTestFinished }) => {
  onTestFinished(await snapshotSfHome(nativeHomedir(), ['inventory@example.com']));
  root = URI.file(await mkdtemp(`${process.env.RUNNER_TEMP ?? tmpdir()}/v4-inventory-`));
  onTestFinished(() => rm(root.fsPath, { recursive: true, force: true }));
  vi.mocked(vscode.extensions.onDidChange).mockReturnValue({ dispose: vi.fn() });
  vi.mocked(vscode.languages.createDiagnosticCollection).mockReturnValue({
    name: 'apex-anon-errors',
    clear: vi.fn(),
    delete: vi.fn(),
    dispose: vi.fn(),
    set: vi.fn(),
    get: () => undefined,
    has: () => false,
    forEach: vi.fn(),
    [Symbol.iterator]: () => [][Symbol.iterator]()
  });
  registrationDisposals = 0;
  vi.mocked(vscode.workspace.registerTextDocumentContentProvider).mockImplementation(() => ({
    dispose: () => {
      registrationDisposals++;
    }
  }));
  vi.stubEnv('FORCE_MEMFS', 'false');
  vi.stubEnv('ESBUILD_PLATFORM', 'node');
  vi.stubEnv('SF_USE_GENERIC_UNIX_KEYCHAIN', 'true');
  coreFs.setFs(coreFs.getVirtualFs());
  installVscodeFs(coreFs.fs.promises as typeof FsPromises);
  SfProject.clearInstances();
  await StateAggregator.clearInstanceAsync();
  const assertHome = isolateSdkHome(Utils.joinPath(root, 'home').fsPath);
  assertHome();
  const classes = Utils.joinPath(root, 'force-app', 'main', 'default', 'classes');
  await coreFs.fs.promises.mkdir(classes.fsPath, { recursive: true });
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(root, 'sfdx-project.json').fsPath,
    JSON.stringify({
      namespace: 'workspace',
      sourceApiVersion: '67.0',
      packageDirectories: [{ path: 'force-app', default: true }]
    })
  );
  await coreFs.fs.promises.writeFile(Utils.joinPath(classes, 'Local.cls').fsPath, 'public class Local {}');
  await coreFs.fs.promises.writeFile(
    Utils.joinPath(classes, 'Local.cls-meta.xml').fsPath,
    '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>'
  );
  await coreFs.fs.promises.mkdir(Utils.joinPath(root, '.sf').fsPath, { recursive: true });
  const config = '{"target-org":"inventory@example.com","org-api-version":"67.0"}';
  await coreFs.fs.promises.writeFile(Utils.joinPath(root, '.sf', 'config.json').fsPath, config);
  await coreFs.fs.promises.mkdir(Global.SF_DIR, { recursive: true });
  await coreFs.fs.promises.mkdir(Global.SFDX_DIR, { recursive: true });
  await coreFs.fs.promises.writeFile(Utils.joinPath(URI.file(Global.SF_DIR), 'config.json').fsPath, config);
  await coreFs.fs.promises.writeFile(Utils.joinPath(URI.file(Global.SFDX_DIR), 'alias.json').fsPath, '{"orgs":{}}');
  assertHome();
  const auth = await AuthInfo.create({
    accessTokenOptions: {
      instanceUrl: 'https://fixture.example',
      accessToken: 'fixture-secret',
      username: 'inventory@example.com',
      orgId,
      namespacePrefix: '',
      isDevHub: false,
      isScratch: false,
      isSandbox: false
    }
  });
  auth.update({ tracksSource: false, refreshToken: 'fixture-refresh-secret' });
  assertHome();
  await auth.save();
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: root, name: 'inventory', index: 0 }]
  });
  const settings: Record<string, unknown> = {
    instanceUrl: 'https://fixture.example',
    accessToken: 'fixture-secret',
    apiVersion: '67.0',
    sessionContext: {
      username: 'inventory@example.com',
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
  vi.spyOn(Connection.prototype, 'request').mockImplementation(function (this: Connection) {
    return jsonResponse(
      Promise.resolve({ totalSize: 1, done: true, records: [{ Id: '005000000000001', Username: this.getUsername() }] })
    );
  });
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
});

it.layer(graph, { buildPerTest: true })(effectTest => {
  effectTest.effect(
    'coalesces real SDK inventory discovery and merges workspace only into its matching namespace',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        const inventory = yield* OrgCatalogInventory;
        const state = yield* OrgCatalogState;
        const list = vi.spyOn(connection.metadata, 'list').mockResolvedValue([
          { fullName: 'Local', type: 'ApexClass', namespacePrefix: 'workspace' },
          { fullName: 'foreign.Local', type: 'ApexClass', namespacePrefix: 'foreign' },
          { fullName: 'Remote', type: 'ApexClass' }
        ] as Awaited<ReturnType<typeof connection.metadata.list>>);
        const [first, second] = yield* Effect.all(
          [inventory.loadType(orgId, 'ApexClass'), inventory.loadType(orgId, 'ApexClass')],
          {
            concurrency: 'unbounded'
          }
        );
        expect(first).toBe(second);
        expect(list).toHaveBeenCalledTimes(1);
        expect(HashMap.size(first.components)).toBe(3);
        expect(
          findInventoryComponent(first.components, { xmlName: 'ApexClass', fullName: 'Local' }, 'workspace')
        ).toMatchObject({ inWorkspace: true, inOrg: true, provenance: 'metadata-api+workspace' });
        expect(
          findInventoryComponent(first.components, { xmlName: 'ApexClass', fullName: 'foreign.Local' }, 'foreign')
        ).toMatchObject({ inWorkspace: false, inOrg: true });
        expect(findInventoryComponent(first.components, { xmlName: 'ApexClass', fullName: 'Remote' })).toMatchObject({
          inWorkspace: false,
          inOrg: true
        });
        expect(yield* state.getInventory(orgId, 'ApexClass')).toBe(first);
      })
  );

  effectTest.effect('projects nested folders and preserves empty folders with no local source', ({ expect }) =>
    Effect.gen(function* () {
      const connection = yield* selectConnection;
      const inventory = yield* OrgCatalogInventory;
      vi.spyOn(connection.metadata, 'list').mockImplementation(
        request =>
          Promise.resolve(
            (Array.isArray(request) ? request[0]!.type : request.type) === 'ReportFolder'
              ? [
                  { fullName: 'Team', type: 'ReportFolder' },
                  { fullName: 'Empty', type: 'ReportFolder' }
                ]
              : [{ fullName: 'Team/Nested/Annual', type: 'Report' }]
          ) as ReturnType<typeof connection.metadata.list>
      );
      const value = yield* inventory.loadType(orgId, 'Report');
      // Pure projections need the same canonical registry, never another runtime/layer graph.
      const project = (parent?: string) => projectChildren(orgId, 'Report', parent, value);
      expect((yield* project()).map(entry => [entry.name, entry.kind])).toEqual([
        ['Empty', 'folder'],
        ['Team', 'folder']
      ]);
      expect((yield* project('Team')).map(entry => [entry.name, entry.kind])).toEqual([['Nested', 'folder']]);
      expect((yield* project('Team/Nested')).map(entry => [entry.name, entry.kind])).toEqual([['Annual', 'component']]);
    })
  );

  effectTest.effect('discovers Classic and Lightning EmailTemplate folders without duplicate names', ({ expect }) =>
    Effect.gen(function* () {
      const connection = yield* selectConnection;
      const inventory = yield* OrgCatalogInventory;
      const list = vi.spyOn(connection.metadata, 'list').mockImplementation(request => {
        const query = Array.isArray(request) ? request[0]! : request;
        const rows =
          query.type === 'EmailFolder'
            ? [{ fullName: 'Classic', type: 'EmailFolder' }]
            : query.type === 'EmailTemplateFolder'
              ? [
                  { fullName: 'Lightning', type: 'EmailTemplateFolder' },
                  { fullName: 'Classic', type: 'EmailTemplateFolder' }
                ]
              : [{ fullName: `${query.folder}/Welcome`, type: 'EmailTemplate' }];
        return Promise.resolve(rows) as ReturnType<typeof connection.metadata.list>;
      });
      const value = yield* inventory.loadType(orgId, 'EmailTemplate');
      const folders = yield* projectChildren(orgId, 'EmailTemplate', undefined, value);
      expect(folders.map(entry => entry.name)).toEqual(['Classic', 'Lightning']);
      expect(HashMap.size(value.components)).toBe(2);
      const requestedTypes = list.mock.calls.map(([request]) =>
        Array.isArray(request) ? request[0]!.type : request.type
      );
      expect(new Set(requestedTypes.slice(0, 2))).toEqual(new Set(['EmailFolder', 'EmailTemplateFolder']));
      expect(requestedTypes.slice(2)).toHaveLength(2);
      expect(requestedTypes.slice(2)).toEqual(['EmailTemplate', 'EmailTemplate']);
    })
  );

  effectTest.effect(
    'uses a genuinely cache-only cold hierarchy, then combines remote and SDK-discovered workspace root types',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        const tree = yield* OrgCatalogTreeProjection;
        const describe = vi.spyOn(connection.metadata, 'describe').mockResolvedValue({
          metadataObjects: [
            { xmlName: 'CustomObject', directoryName: 'objects', inFolder: false, metaFile: false, childXmlNames: [] }
          ],
          organizationNamespace: '',
          partialSaveAllowed: true,
          testRequired: false
        });
        expect(yield* tree.getChildrenCached(orgId, { xmlName: 'ApexClass' })).toBeUndefined();
        expect(describe).not.toHaveBeenCalled();
        const hierarchyRoot = yield* tree.getChildren(orgId);
        expect(hierarchyRoot.map(entry => [entry.name, entry.inOrg, entry.inWorkspace])).toEqual([
          ['ApexClass', false, true],
          ['CustomObject', true, false]
        ]);
        expect(yield* tree.getChildrenCached(orgId, {})).toEqual(hierarchyRoot);
        expect(describe).toHaveBeenCalledTimes(1);
      })
  );

  effectTest.effect.each(['failing', 'blocked'] as const)(
    'reads public cached hierarchies and completeness with %s connection acquisition',
    (mode, { expect }) =>
      Effect.gen(function* () {
        // Commit existing observations without selecting a connection: a real selection forks auth enrichment,
        // whose later config/alias reads must not be attributed to these cache-only requests.
        const changes = yield* OrgChanges;
        yield* changes.update(() => Effect.succeed({ orgId, username: 'inventory@example.com' }));
        const state = yield* OrgCatalogState;
        yield* state.ensureHydrated(orgId);
        const observedAt = '2026-10-30T00:00:00.000Z';
        const components = yield* mergeInventory({
          orgId,
          xmlName: 'ApexClass',
          orgComponents: [{ fullName: 'Remote' }],
          workspaceUris: HashMap.empty(),
          observedAt
        });
        yield* state.setInventory(orgId, 'ApexClass', {
          observedAt,
          complete: true,
          components,
          componentIdentityOrder: [...HashMap.keys(components)],
          folders: HashMap.empty(),
          folderFullNameOrder: []
        });
        yield* (yield* OrgCatalogTreeProjection).getChildren(orgId, { xmlName: 'ApexClass' });
        const catalog = yield* OrgMetadataCatalog;
        const connections = yield* ConnectionService;
        const unavailable =
          mode === 'blocked'
            ? Effect.never
            : Effect.fail(new NoTargetOrgConfiguredError({ message: 'Connection acquisition must not run' }));
        const getConnection = vi.spyOn(connections, 'getConnection').mockReturnValue(unavailable);
        const getConnectionForOrg = vi.spyOn(connections, 'getConnectionForOrg').mockReturnValue(unavailable);
        const config = yield* ConfigService;
        const aliases = yield* AliasService;
        const configRead = vi.spyOn(config, 'getConfigAggregator');
        const targetRead = vi.spyOn(config, 'getTargetOrg');
        const aliasRead = vi.spyOn(aliases, 'getAliasesFromUsername');
        const authRead = vi.spyOn(AuthInfo, 'create');
        const createConnection = vi.mocked(Connection.create);
        const descriptions = yield* MetadataDescribeService;
        const list = vi.spyOn(descriptions, 'listMetadata');
        const describe = vi.spyOn(descriptions, 'describe');
        const describeObject = vi.spyOn(descriptions, 'describeCustomObject');

        const loaded = yield* catalog.getChildren({ type: 'ApexClass' }, { consistency: 'cache-only' });
        expect(loaded.map(entry => entry.reference)).toEqual([{ type: 'ApexClass', fullName: 'Remote' }]);
        expect(yield* catalog.getChildren({ type: 'ApexClass' }, { consistency: 'cache-only' })).toEqual(loaded);
        expect(yield* catalog.hasTypeInventory('ApexClass')).toBe(true);
        expect(yield* catalog.getChildren({ type: 'Report' }, { consistency: 'cache-only' })).toEqual([]);
        expect(yield* catalog.getChildren({}, { consistency: 'cache-only' })).toEqual([]);
        expect(yield* catalog.hasTypeInventory('Report')).toBe(false);
        expect(getConnection).not.toHaveBeenCalled();
        expect(getConnectionForOrg).not.toHaveBeenCalled();
        expect(configRead).not.toHaveBeenCalled();
        expect(targetRead).not.toHaveBeenCalled();
        expect(aliasRead).not.toHaveBeenCalled();
        expect(authRead).not.toHaveBeenCalled();
        expect(createConnection).not.toHaveBeenCalled();
        expect(list).not.toHaveBeenCalled();
        expect(describe).not.toHaveBeenCalled();
        expect(describeObject).not.toHaveBeenCalled();
      })
  );

  effectTest.effect(
    'reads expanded Broker objects and fields through the public cache without connection selection',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        vi.spyOn(connection.metadata, 'list').mockImplementation(
          request =>
            Promise.resolve(
              (Array.isArray(request) ? request[0]!.type : request.type) === 'CustomObject'
                ? [{ type: 'CustomObject', fullName: 'Broker__c' }]
                : ['Email__c', 'Mobile_Phone__c', 'Phone__c', 'Picture__c'].map(name => ({
                    type: 'CustomField',
                    fullName: `Broker__c.${name}`
                  }))
            ) as ReturnType<typeof connection.metadata.list>
        );
        vi.spyOn(connection, 'describe').mockResolvedValue({
          name: 'Broker__c',
          label: 'Broker',
          custom: true,
          queryable: true,
          fields: [],
          childRelationships: []
        } as unknown as DescribeSObjectResult);
        const catalog = yield* OrgMetadataCatalog;
        const objects = yield* catalog.getChildren({ type: 'CustomObject' });
        const fields = yield* catalog.getChildren({ type: 'CustomObject', fullName: 'Broker__c' });
        expect(fields.map(entry => entry.reference)).toEqual(
          ['Email__c', 'Mobile_Phone__c', 'Phone__c', 'Picture__c'].map(name => ({
            type: 'CustomField',
            fullName: `Broker__c.${name}`
          }))
        );
        const connections = yield* ConnectionService;
        const acquire = vi.spyOn(connections, 'getConnection').mockReturnValue(Effect.never);
        const acquireForOrg = vi.spyOn(connections, 'getConnectionForOrg').mockReturnValue(Effect.never);
        expect(yield* catalog.getChildren({ type: 'CustomObject' }, { consistency: 'cache-only' })).toEqual(objects);
        expect(
          yield* catalog.getChildren({ type: 'CustomObject', fullName: 'Broker__c' }, { consistency: 'cache-only' })
        ).toEqual(fields);
        expect(acquire).not.toHaveBeenCalled();
        expect(acquireForOrg).not.toHaveBeenCalled();
      })
  );

  effectTest.effect(
    'reports actual missing SDR source content once using injected localized messages and does not claim workspace absence',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* selectConnection;
        const workspace = yield* OrgCatalogWorkspace;
        yield* Effect.promise(() =>
          coreFs.fs.promises.unlink(Utils.joinPath(root, 'force-app', 'main', 'default', 'classes', 'Local.cls').fsPath)
        );
        const report = vi.spyOn(vscode.window, 'showErrorMessage');
        expect((yield* workspace.scanWorkspaceInventory('ApexClass')).workspacePresenceAvailable).toBe(false);
        expect((yield* workspace.scanWorkspaceInventory('ApexClass')).workspacePresenceAvailable).toBe(false);
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(expect.stringContaining('Missing ApexClass content:'));
      })
  );

  effectTest.effect('projects custom-field inventory and describe-only fields beneath their object', ({ expect }) =>
    Effect.gen(function* () {
      const connection = yield* selectConnection;
      const tree = yield* OrgCatalogTreeProjection;
      vi.spyOn(connection.metadata, 'list').mockImplementation(
        request =>
          Promise.resolve(
            (Array.isArray(request) ? request[0]!.type : request.type) === 'CustomObject'
              ? [{ fullName: 'Account', type: 'CustomObject' }]
              : [{ fullName: 'Account.Inventory__c', type: 'CustomField' }]
          ) as ReturnType<typeof connection.metadata.list>
      );
      const field = {
        name: 'Describe__c',
        label: 'Describe',
        type: 'string',
        custom: true,
        aggregatable: true,
        filterable: true,
        groupable: true,
        nillable: true,
        sortable: true
      };
      vi.spyOn(connection, 'describe').mockResolvedValue({
        name: 'Account',
        label: 'Account',
        custom: false,
        queryable: true,
        fields: [field],
        childRelationships: []
      } as unknown as DescribeSObjectResult);
      const children = yield* tree.getChildren(orgId, { xmlName: 'CustomObject', fullName: 'Account' });
      expect(children.map(entry => entry.name)).toEqual(['Describe__c', 'Inventory__c']);
      expect(children[0]).toMatchObject({ inOrg: true, field: { name: 'Describe__c', type: 'string' } });
      expect(children[1]).not.toHaveProperty('field');
    })
  );

  effectTest.effect('caches a successful in-flight inventory when another metadata type is invalidated', ({ expect }) =>
    Effect.gen(function* () {
      const connection = yield* selectConnection;
      const inventory = yield* OrgCatalogInventory;
      const state = yield* OrgCatalogState;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const list = vi.spyOn(connection.metadata, 'list').mockImplementationOnce(async () => {
        entered.resolve();
        await release.promise;
        return [{ type: 'ApexClass', fullName: 'Remote' }] as Awaited<ReturnType<typeof connection.metadata.list>>;
      });
      const loading = yield* inventory.loadType(orgId, 'ApexClass').pipe(Effect.forkScoped);
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
      yield* Effect.promise(() => entered.promise);
      yield* state.invalidateTypes(orgId, new Set(['CustomObject']));
      release.resolve();
      const loaded = yield* Fiber.join(loading);
      expect(loaded.complete).toBe(true);
      expect(loaded.componentIdentityOrder).toHaveLength(1);
      expect(yield* state.getInventory(orgId, 'ApexClass')).toBe(loaded);
      expect(yield* inventory.loadType(orgId, 'ApexClass')).toBe(loaded);
      expect(list).toHaveBeenCalledTimes(1);
    })
  );

  effectTest.effect.each([false, true])(
    'rechecks Tooling Apex revisions and reuses shadow files, protected=%s',
    (protectedSource, { expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        const revision = '2026-10-30T00:00:00.000Z';
        vi.spyOn(connection.metadata, 'list').mockResolvedValue([
          { type: 'ApexClass', fullName: 'Remote', lastModifiedDate: revision }
        ] as Awaited<ReturnType<typeof connection.metadata.list>>);
        let queries = 0;
        vi.spyOn(connection, 'request').mockImplementation(function (this: Connection, options) {
          const url = decodeURIComponent(typeof options === 'string' ? options : options.url).replaceAll('+', ' ');
          if (url.includes('FROM ApexClass')) {
            queries++;
            return jsonResponse(
              Promise.resolve({
                totalSize: 1,
                done: true,
                records: [{ Body: protectedSource ? '(hidden)' : 'public class Remote {}', LastModifiedDate: revision }]
              })
            );
          }
          return jsonResponse(
            Promise.resolve({
              totalSize: 1,
              done: true,
              records: [{ Id: '005000000000001', Username: this.getUsername() }]
            })
          );
        });
        const documents = yield* OrgCatalogDocuments;
        const uri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/Remote.cls`);
        const expected = protectedSource
          ? "// Source code for managed class 'Remote' is protected."
          : 'public class Remote {}';
        expect(yield* documents.readDocumentUri(orgId, uri)).toBe(expected);
        expect(yield* documents.readDocumentUri(orgId, uri)).toBe(expected);
        expect(queries).toBe(2);
        expect(
          String(
            yield* Effect.promise(() =>
              coreFs.fs.promises.readFile(
                Utils.joinPath(root, 'force-app', 'main', 'default', 'classes', 'Local.cls').fsPath
              )
            )
          )
        ).toBe('public class Local {}');
        expect(
          (yield* Effect.promise(() =>
            coreFs.fs.promises.readdir(
              Utils.joinPath(root, '.sf', 'orgs', orgId, 'remoteMetadata', 'catalog-staging').fsPath,
              { recursive: true }
            )
          )).some(name => name.endsWith('.__staging__'))
        ).toBe(false);
        expect(queries).toBe(2);
      })
  );

  effectTest.effect(
    'serves the canonical public catalog, refreshes real inventories, and never discovers org inventory for consumer-owned references',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        const list = vi
          .spyOn(connection.metadata, 'list')
          .mockResolvedValue([{ type: 'ApexClass', fullName: 'Remote' }] as Awaited<
            ReturnType<typeof connection.metadata.list>
          >);
        const catalog = yield* OrgMetadataCatalog;
        expect(yield* catalog.hasTypeInventory('ApexClass')).toBe(false);
        expect(yield* catalog.getChildren({ type: 'ApexClass' }, { consistency: 'cache-only' })).toEqual([]);
        const resolved = yield* catalog.resolveComponents([
          { type: 'ApexClass', fullName: 'Local' },
          { type: 'ApexClass', fullName: 'Remote' }
        ]);
        expect(resolved.map(value => value.presence)).toEqual(['both', 'org']);
        expect(resolved[0]?.preferredUri.scheme).toBe('file');
        expect(resolved[1]?.preferredUri.scheme).toBe('sf-org-metadata');
        expect(list).not.toHaveBeenCalled();
        const entries = yield* catalog.getEntries([{ type: 'ApexClass', fullName: 'Remote' }]);
        expect(entries[0]).toMatchObject({ reference: { type: 'ApexClass', fullName: 'Remote' }, inOrg: true });
        // Consumer discovery is a partial observation, not a complete type inventory.
        expect(yield* catalog.hasTypeInventory('ApexClass')).toBe(false);
        yield* catalog.getChildren({ type: 'ApexClass' });
        expect(yield* catalog.hasTypeInventory('ApexClass')).toBe(true);
        expect(list).toHaveBeenCalledTimes(1);
        list.mockResolvedValue([{ type: 'ApexClass', fullName: 'Fresh' }] as Awaited<
          ReturnType<typeof connection.metadata.list>
        >);
        expect(
          (yield* catalog.getEntries([{ type: 'ApexClass', fullName: 'Fresh' }], { consistency: 'refresh' }))[0]
        ).toMatchObject({ reference: { type: 'ApexClass', fullName: 'Fresh' } });
        expect(list).toHaveBeenCalledTimes(2);
      })
  );

  effectTest.effect(
    'finds workspace Apex evidence and reports absent Tooling evidence without loading full inventory',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectConnection;
        const query = vi.spyOn(connection.tooling, 'query').mockResolvedValue({
          totalSize: 0,
          done: true,
          records: []
        } as Awaited<ReturnType<typeof connection.tooling.query>>);
        const catalog = yield* OrgMetadataCatalog;
        const results = yield* catalog.find({
          evidence: [
            { type: 'ApexClass', fullName: 'Local' },
            { type: 'ApexClass', fullName: 'Missing' }
          ],
          resultKinds: ['component']
        });
        expect(results[0]).toMatchObject({
          _tag: 'component',
          reference: { type: 'ApexClass', fullName: 'Local' },
          entry: { inWorkspace: true, inOrg: false, provenance: 'workspace' }
        });
        expect(results[1]).toEqual({
          _tag: 'not-found',
          reference: { type: 'ApexClass', fullName: 'Missing' },
          resultKind: 'component'
        });
        expect(query).toHaveBeenCalledTimes(2);
        expect(String(query.mock.calls[0]?.[0])).toContain('NamespacePrefix = null');
        expect(String(query.mock.calls[1]?.[0])).toContain('NamespacePrefix = null');
      })
  );

  effectTest.effect('resolves decomposed metadata definitions and children to their XML artifacts', ({ expect }) =>
    Effect.gen(function* () {
      yield* selectConnection;
      const objectDirectory = Utils.joinPath(root, 'force-app', 'main', 'default', 'objects', 'Broker__c');
      const objectDefinition = Utils.joinPath(objectDirectory, 'Broker__c.object-meta.xml');
      const fieldDefinition = Utils.joinPath(objectDirectory, 'fields', 'Email__c.field-meta.xml');
      const compactLayoutDefinition = Utils.joinPath(
        objectDirectory,
        'compactLayouts',
        'Compact.compactLayout-meta.xml'
      );
      const listViewDefinition = Utils.joinPath(objectDirectory, 'listViews', 'All.listView-meta.xml');
      yield* Effect.all(
        [fieldDefinition, compactLayoutDefinition, listViewDefinition].map(definition =>
          Effect.promise(() => coreFs.fs.promises.mkdir(Utils.dirname(definition).fsPath, { recursive: true }))
        ),
        { concurrency: 'unbounded', discard: true }
      );
      yield* Effect.all(
        [
          Effect.promise(() =>
            coreFs.fs.promises.writeFile(
              objectDefinition.fsPath,
              '<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"><label>Broker</label><pluralLabel>Brokers</pluralLabel><nameField><label>Broker Name</label><type>Text</type></nameField><deploymentStatus>Deployed</deploymentStatus><sharingModel>ReadWrite</sharingModel></CustomObject>'
            )
          ),
          Effect.promise(() =>
            coreFs.fs.promises.writeFile(
              fieldDefinition.fsPath,
              '<CustomField xmlns="http://soap.sforce.com/2006/04/metadata"><fullName>Email__c</fullName><label>Email</label><type>Email</type></CustomField>'
            )
          ),
          Effect.promise(() =>
            coreFs.fs.promises.writeFile(
              compactLayoutDefinition.fsPath,
              '<CompactLayout xmlns="http://soap.sforce.com/2006/04/metadata"><fullName>Compact</fullName><label>Compact</label></CompactLayout>'
            )
          ),
          Effect.promise(() =>
            coreFs.fs.promises.writeFile(
              listViewDefinition.fsPath,
              '<ListView xmlns="http://soap.sforce.com/2006/04/metadata"><fullName>All</fullName></ListView>'
            )
          )
        ],
        { concurrency: 'unbounded', discard: true }
      );
      const catalog = yield* OrgMetadataCatalog;
      const results = yield* catalog.find({
        evidence: [
          { type: 'CustomObject', fullName: 'Broker__c' },
          { type: 'CustomField', fullName: 'Broker__c.Email__c' },
          { type: 'CompactLayout', fullName: 'Broker__c.Compact' },
          { type: 'ListView', fullName: 'Broker__c.All' }
        ],
        resultKinds: ['component']
      });
      const components = results.filter(
        (result): result is Extract<(typeof results)[number], { readonly _tag: 'component' }> =>
          result._tag === 'component'
      );
      expect(components.map(result => result.entry.workspaceUri?.toString())).toEqual([
        objectDefinition.toString(),
        fieldDefinition.toString(),
        compactLayoutDefinition.toString(),
        listViewDefinition.toString()
      ]);
      expect(components.map(result => result.entry.documentUri.toString())).toEqual([
        objectDefinition.toString(),
        fieldDefinition.toString(),
        compactLayoutDefinition.toString(),
        listViewDefinition.toString()
      ]);
    })
  );
});

it.layer(providerGraph, { buildPerTest: true })(effectTest => {
  effectTest.effect(
    'registers one real text provider, reads native Tooling source, notifies requested documents, and disposes the registration',
    ({ expect, onTestFinished }) =>
      Effect.gen(function* () {
        yield* selectProviderConnection.pipe(Effect.map(installApexReader));
        const provider = registeredProvider();
        const uri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/Remote.cls`);
        const changed = Promise.withResolvers<string>();
        assert.ok(provider.onDidChange);
        const listener = provider.onDidChange(value => changed.resolve(value.toString()));
        yield* Effect.addFinalizer(() => Effect.sync(() => listener.dispose()));
        expect(yield* Effect.promise(async () => provider.provideTextDocumentContent(uri, providerToken))).toBe(
          'public class Remote {}'
        );
        const catalogChanges = yield* OrgMetadataCatalogChangePubSub;
        yield* PubSub.publish(catalogChanges, {
          kind: 'tracking',
          orgId,
          references: [{ xmlName: 'ApexClass', fullName: 'Remote' }]
        });
        expect(yield* Effect.promise(() => changed.promise)).toBe(uri.toString());
        expect(vscode.workspace.registerTextDocumentContentProvider).toHaveBeenCalledTimes(1);
        onTestFinished(() => expect(registrationDisposals).toBe(1));
      })
  );

  effectTest.effect(
    'excludes .sf changes and invalidates workspace inventory before notifying open org documents',
    ({ expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectProviderConnection;
        const state = yield* OrgCatalogState;
        installApexReader(connection);
        const provider = registeredProvider();
        const uri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/Remote.cls`);
        const events: URI[] = [];
        assert.ok(provider.onDidChange);
        const listener = provider.onDidChange(value => events.push(URI.parse(value.toString())));
        yield* Effect.addFinalizer(() => Effect.sync(() => listener.dispose()));
        yield* Effect.promise(async () => provider.provideTextDocumentContent(uri, providerToken));
        expect(yield* state.getInventory(orgId, 'ApexClass')).toBeDefined();
        const files = yield* FileChangePubSub;
        yield* PubSub.publish(files, {
          type: 'change' as const,
          uri: Utils.joinPath(root, '.sf', 'orgs', orgId, 'metadata-shadow', 'internal')
        });
        yield* TestClock.adjust(Duration.millis(100));
        expect(events).toEqual([]);
        const changed = Promise.withResolvers<void>();
        const invalidated: boolean[] = [];
        const context = yield* Effect.context<never>();
        const observation = provider.onDidChange(() =>
          Effect.runPromiseWith(context)(state.getInventory(orgId, 'ApexClass')).then(
            value => {
              invalidated.push(value === undefined);
              changed.resolve();
            },
            error => changed.reject(error)
          )
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => observation.dispose()));
        yield* PubSub.publish(files, {
          type: 'change' as const,
          uri: Utils.joinPath(root, 'force-app', 'main', 'default', 'classes', 'Local.cls')
        });
        yield* TestClock.adjust(Duration.millis(100));
        yield* Effect.promise(() => changed.promise);
        expect(invalidated).toEqual([true]);
        expect(events.map(value => value.toString())).toEqual([uri.toString()]);
      })
  );

  effectTest.effect.each([false, true])(
    'defers active-operation workspace events and correlates metadata notification paths, matched=%s',
    (matched, { expect }) =>
      Effect.gen(function* () {
        const connection = yield* selectProviderConnection;
        const state = yield* OrgCatalogState;
        installApexReader(connection);
        const provider = registeredProvider();
        const uri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/Remote.cls`);
        const events: string[] = [];
        const notified = Promise.withResolvers<void>();
        assert.ok(provider.onDidChange);
        const listener = provider.onDidChange(value => {
          events.push(value.toString());
          notified.resolve();
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => listener.dispose()));
        yield* Effect.promise(async () => provider.provideTextDocumentContent(uri, providerToken));
        const active = yield* ActiveMetadataOperationRef;
        const files = yield* FileChangePubSub;
        const metadata = yield* MetadataChangeNotificationService;
        const source = Utils.joinPath(root, 'force-app', 'main', 'default', 'classes', 'Local.cls');
        yield* SubscriptionRef.set(active, 1);
        yield* PubSub.publish(files, { type: 'change' as const, uri: source });
        yield* TestClock.adjust(Duration.millis(125));
        expect(events).toEqual([]);
        expect(yield* state.getInventory(orgId, 'ApexClass')).toBeDefined();
        if (matched)
          yield* metadata.publishOperation({
            orgId,
            operation: 'retrieve',
            completedAt: '2026-10-30T00:00:00.000Z',
            changes: [
              {
                metadataType: 'ApexClass',
                fullName: 'Local',
                changeType: 'changed',
                fileUri: Option.some(source)
              }
            ]
          });
        yield* SubscriptionRef.set(active, 0);
        yield* TestClock.adjust(Duration.millis(125));
        if (!matched) yield* Effect.promise(() => notified.promise);
        expect(events).toEqual(matched ? [] : [uri.toString()]);
      })
  );

  effectTest.effect(
    'closes inactive org text/diff tabs on clear, keeps workspace tabs, and stops notifying removed requests',
    ({ expect, onTestFinished }) =>
      Effect.gen(function* () {
        yield* selectProviderConnection.pipe(Effect.map(installApexReader));
        const provider = registeredProvider();
        const uri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/Remote.cls`);
        const workspaceUri = Utils.joinPath(root, 'force-app', 'main', 'default', 'classes', 'Local.cls');
        const orgTab = { input: new vscode.TabInputText(uri) } as vscode.Tab;
        const workspaceTab = { input: new vscode.TabInputText(workspaceUri) } as vscode.Tab;
        const diffTab = { input: new vscode.TabInputTextDiff(uri, workspaceUri) } as vscode.Tab;
        const previousTabs = Object.getOwnPropertyDescriptor(vscode.window, 'tabGroups');
        const closed = Promise.withResolvers<readonly vscode.Tab[]>();
        Object.defineProperty(vscode.window, 'tabGroups', {
          configurable: true,
          value: {
            all: [{ tabs: [orgTab, workspaceTab, diffTab] }],
            close: (tabs: readonly vscode.Tab[]) => {
              closed.resolve(tabs);
              return Promise.resolve(true);
            }
          }
        });
        onTestFinished(() => {
          if (previousTabs) Object.defineProperty(vscode.window, 'tabGroups', previousTabs);
          else Reflect.deleteProperty(vscode.window, 'tabGroups');
        });
        const notifications: string[] = [];
        assert.ok(provider.onDidChange);
        const listener = provider.onDidChange(value => notifications.push(value.toString()));
        yield* Effect.addFinalizer(() => Effect.sync(() => listener.dispose()));
        yield* Effect.promise(async () => provider.provideTextDocumentContent(uri, providerToken));
        yield* OrgChanges.use(changes => changes.clear);
        expect(yield* Effect.promise(() => closed.promise)).toEqual([orgTab, diffTab]);
        yield* Effect.promise(async () =>
          expect(Promise.resolve(provider.provideTextDocumentContent(uri, providerToken))).rejects.toBeDefined()
        );
        const catalogChanges = yield* OrgMetadataCatalogChangePubSub;
        yield* PubSub.publish(catalogChanges, { kind: 'tracking', orgId, references: [] });
        expect(notifications).toEqual([]);
      })
  );
});

test.each([
  { options: { userId: '005000000000001' }, condition: "LogUserId = '005000000000001'" },
  { options: { userId: '005000000000001', userIds: [] }, condition: "LogUserId = '005000000000001'" },
  {
    options: { userId: '005000000000001', userIds: ['005000000000002'] },
    condition: "LogUserId IN ('005000000000002')"
  }
])('preserves legacy log user filtering through the catalog bridge: $options', async ({ options, condition }) => {
  const owner = await createCatalogRuntime(
    catalogProviderLayers.pipe(Layer.provide(hostLayers), Layer.orDie),
    text => text,
    { orgOperationSuperseded: 'Org changed', viewSuggestions: 'View Suggestions' },
    changedOrgId => `Org changed: ${changedOrgId}`
  );
  try {
    const result = await owner.host.getConnection(undefined, new AbortController().signal);
    assert.equal(result._tag, 'Success');
    const request = vi
      .spyOn(result.value, 'request')
      .mockImplementation(() => jsonResponse(Promise.resolve({ totalSize: 0, done: true, records: [] })));
    expect(await owner.host.listLogs(25, options, new AbortController().signal)).toEqual({
      _tag: 'Success',
      value: []
    });
    const queries = request.mock.calls
      .map(([input]) => decodeURIComponent(typeof input === 'string' ? input : input.url).replaceAll('+', ' '))
      .filter(url => url.includes('/tooling/query'));
    expect(queries.length).toBeGreaterThan(0);
    queries.forEach(url =>
      expect(url).toContain(`FROM ApexLog WHERE ${condition} ORDER BY StartTime DESC, Id DESC LIMIT 25`)
    );
  } finally {
    await owner.dispose();
  }
});

test('projects only the explicit public keys from one owning graph and shares native SDK identity with its legacy host', async () => {
  const owner = await createCatalogRuntime(
    catalogProviderLayers.pipe(Layer.provide(hostLayers), Layer.orDie),
    text => text.replaceAll('fixture-secret', '<redacted>'),
    { orgOperationSuperseded: 'Org changed', viewSuggestions: 'View Suggestions' },
    changedOrgId => `Org changed: ${changedOrgId}`
  );
  const api: SalesforceVSCodeServicesApiV2 = owner;
  const services = api.v2.services;
  const context = services.prebuiltServicesDependencies;
  try {
    expect([...context.mapUnsafe.keys()].toSorted()).toEqual(
      Object.values(publicServiceKeys)
        .map(key => key.key)
        .toSorted()
    );
    expect(Option.isNone(Context.getOption(context, OrgChanges))).toBe(true);
    expect(Option.isNone(Context.getOption(context, OrgCatalogState))).toBe(true);
    expect(services.OrgMetadataCatalog).toBe(OrgMetadataCatalog);
    const legacy = await owner.host.getConnection(undefined, new AbortController().signal);
    assert.equal(legacy._tag, 'Success');
    const direct = await Effect.runPromise(
      ConnectionService.use(service => service.getConnection()).pipe(Effect.provide(services.prebuiltServicesLayer))
    );
    expect(direct).toBe(legacy.value);
    expect(direct).toBeInstanceOf(Connection);
    const project = await Effect.runPromise(Context.get(context, ProjectService).getSfProject());
    expect(project.getPath()).toBe(root.fsPath);
    expect(vscode.workspace.createFileSystemWatcher).toHaveBeenCalledTimes(1);
    expect(vscode.workspace.registerTextDocumentContentProvider).toHaveBeenCalledTimes(1);
    expect(await owner.dispose()).toEqual({ _tag: 'Success', value: undefined });
    expect(await owner.dispose()).toEqual({ _tag: 'Success', value: undefined });
    expect(registrationDisposals).toBe(1);
  } finally {
    await owner.dispose();
  }
});

test('binds public clear to the authoritative writer and awaits mirror acknowledgment', async () => {
  const owner = await createCatalogRuntime(
    catalogProviderLayers.pipe(Layer.provide(hostLayers), Layer.orDie),
    text => text,
    { orgOperationSuperseded: 'Org changed', viewSuggestions: 'View Suggestions' },
    changedOrgId => `Org changed: ${changedOrgId}`
  );
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const cliId = Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001');
  const identities = { cliId, webUserId: 'web-user' };
  try {
    const changes = await owner.runtime.runPromise(OrgChanges);
    await owner.runtime.runPromise(changes.update(() => Effect.succeed({ orgId, username: 'user', ...identities })));
    const mirror = await owner.host.subscribeOrgChanges(async value => {
      if (!value.orgId) {
        entered.resolve();
        await release.promise;
      }
    });
    assert.equal(mirror._tag, 'Success');
    let cleared = false;
    const clearing = Effect.runPromise(owner.v2.services.ClearDefaultOrgRef()).then(() => {
      cleared = true;
    });
    await entered.promise;
    await setImmediate();
    expect(cleared).toBe(false);
    expect(
      await owner.runtime.runPromise(
        SubscriptionRef.get(Context.get(owner.v2.services.prebuiltServicesDependencies, publicServiceKeys.TargetOrgRef))
      )
    ).toEqual(identities);
    release.resolve();
    await clearing;
    const after = await owner.runtime.runPromise(changes.snapshot);
    expect(after).toEqual(identities);
    await mirror.value();
  } finally {
    release.resolve();
    await owner.dispose();
  }
});

test('clears runtime publication even when a finalizer fails', async () => {
  const defect = new Error('runtime cleanup failed');
  const owner = await createCatalogRuntime(
    Layer.merge(catalogProviderLayers, Layer.effectDiscard(Effect.addFinalizer(() => Effect.die(defect)))).pipe(
      Layer.provide(hostLayers),
      Layer.provideMerge(OtlpExporter.layerFlusher),
      Layer.orDie
    ),
    text => text,
    { orgOperationSuperseded: 'Org changed', viewSuggestions: 'View Suggestions' },
    changedOrgId => `Org changed: ${changedOrgId}`
  );
  setServicesRuntime(owner.runtime);
  expect(isServicesRuntimeReady()).toBe(true);
  try {
    const result = await Effect.runPromiseExit(disposeServicesRuntime());
    expect(result._tag).toBe('Failure');
    if (result._tag === 'Failure')
      expect(result.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    expect(isServicesRuntimeReady()).toBe(false);
    expect(await Effect.runPromise(getServicesRuntime().pipe(Effect.flip))).toMatchObject({
      _tag: 'ServicesRuntimeNotReady'
    });
  } finally {
    await owner.dispose();
  }
});
