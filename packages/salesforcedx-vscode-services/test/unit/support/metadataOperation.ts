/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { AuthInfo, Connection, Global, SfProject, StateAggregator } from '@salesforce/core';
import coreFs from '@salesforce/core/fs';
import type { ComponentSet } from '@salesforce/source-deploy-retrieve';
import {
  ComponentSetService,
  ConnectionService,
  MetadataRetrieveService,
  OrgId,
  TargetOrgRef
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';

import * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { catalogLayers } from '../../../src/catalogLayers.js';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { LightningComponentServiceLayer } from '../../../src/core/lightningComponentService.js';
import { MetadataDeleteServiceLayer } from '../../../src/core/metadataDeleteService.js';
import { MetadataDeployServiceLayer } from '../../../src/core/metadataDeployService.js';
import { MetadataOperationMessages } from '../../../src/core/metadataOperationMessages.js';
import { OrgCatalogMessages } from '../../../src/orgCatalog/orgCatalogMessages.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { nativeHomedir, snapshotSfHome } from './fixtureHome.mjs';
import { isolateSdkHome } from './isolateSdkHome.js';
import { installVscodeFs } from './vscodeFs.js';

const createConnection = Connection.create.bind(Connection);
const originalFs = coreFs.fs;
const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const graph = Layer.mergeAll(
  MetadataDeployServiceLayer,
  MetadataDeleteServiceLayer,
  LightningComponentServiceLayer
).pipe(
  Layer.provideMerge(catalogLayers),
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(ConnectionHost, {
        globalState: {
          get: () => undefined,
          update: () => Promise.resolve(undefined),
          keys: () => [],
          setKeysForSync: () => undefined
        },
        messages: {
          expired: 'expired',
          expiredDetail: 'expired',
          login: 'login',
          refreshFailed: 'failed',
          orgChanged: id => `Org changed: ${id}`
        }
      }),
      Layer.succeed(MetadataOperationMessages, {
        deploying: count => `Deploying ${count} component${count === 1 ? '' : 's'}`,
        deleting: count => `Deleting ${count} component${count === 1 ? '' : 's'}`
      }),
      Layer.succeed(OrgCatalogMessages, {
        documentOpenFailed: error => `Could not load org metadata source: ${error}`,
        workspaceMissingContent: (type, xml, content) => `Missing ${type}: ${xml} → ${content}`,
        workspaceScanFailed: (type, error) => `Cannot scan ${type}: ${error}`
      }),
      Layer.succeed(WebFileSystemProvider, { get: () => undefined })
    )
  )
);

const username = 'operation@example.com';
type FixtureOptions = {
  tracksSource?: boolean;
  withApexClass?: boolean;
  sourceMembers?: readonly Record<string, unknown>[];
};

const prepareWorkspace = async (options: FixtureOptions) => {
  const checkOriginalHome = await snapshotSfHome(nativeHomedir(), [username]);
  const directory = await FsPromises.mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'v4-metadata-operation-'));
  const dispose = async () => {
    try {
      await StateAggregator.clearInstanceAsync();
      SfProject.clearInstances();
    } finally {
      vi.restoreAllMocks();
      coreFs.setFs(originalFs);
      vi.unstubAllEnvs();
      try {
        await checkOriginalHome();
      } finally {
        await FsPromises.rm(directory, { recursive: true, force: true });
      }
    }
  };
  try {
    return { workspace: await setup(directory, options), dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
};

const setup = async (
  directory: string,
  { tracksSource = false, withApexClass = true, sourceMembers = [] }: FixtureOptions
) => {
  vi.stubEnv('FORCE_MEMFS', 'false');
  vi.stubEnv('ESBUILD_PLATFORM', 'node');
  vi.stubEnv('SF_USE_GENERIC_UNIX_KEYCHAIN', 'true');
  coreFs.setFs(coreFs.getVirtualFs());
  SfProject.clearInstances();
  installVscodeFs(FsPromises);
  const root = URI.file(directory);
  const fs = coreFs.fs.promises;
  const assertHome = isolateSdkHome(join(root.fsPath, 'home'));
  assertHome();
  await StateAggregator.clearInstanceAsync();
  const classes = Utils.joinPath(root, 'force-app', 'main', 'default', 'classes');
  const source = Utils.joinPath(classes, 'Remote.cls');
  await fs.mkdir(Utils.joinPath(root, 'force-app').fsPath, { recursive: true });
  if (withApexClass) {
    await fs.mkdir(classes.fsPath, { recursive: true });
    await fs.writeFile(source.fsPath, 'public class Remote { /* local */ }');
    await fs.writeFile(
      Utils.joinPath(classes, 'Remote.cls-meta.xml').fsPath,
      '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>'
    );
  }
  await fs.writeFile(
    Utils.joinPath(root, 'sfdx-project.json').fsPath,
    JSON.stringify({
      packageDirectories: [{ path: 'force-app', default: true }],
      namespace: '',
      sourceApiVersion: '67.0'
    })
  );
  const config = JSON.stringify({ 'target-org': username, 'org-api-version': '67.0' });
  for (const folder of [Utils.joinPath(root, '.sf').fsPath, Global.SF_DIR, Global.SFDX_DIR]) {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(join(folder, 'config.json'), config);
  }
  await fs.writeFile(join(Global.SFDX_DIR, 'alias.json'), '{"orgs":{}}');
  assertHome();
  const auth = await AuthInfo.create({
    accessTokenOptions: {
      username,
      orgId,
      accessToken: 'fixture-secret',
      instanceUrl: 'https://fixture.example',
      namespacePrefix: '',
      isDevHub: false,
      isScratch: false,
      isSandbox: false
    }
  });
  auth.update({ refreshToken: 'fixture-refresh-secret', tracksSource });
  assertHome();
  await auth.save();
  const settings: Record<string, unknown> = {
    instanceUrl: 'https://fixture.example',
    accessToken: 'fixture-secret',
    apiVersion: '67.0',
    sessionContext: {
      username,
      orgId,
      userId: '005000000000001',
      namespacePrefix: '',
      isDevHub: false,
      isScratch: false,
      isSandbox: false
    }
  };
  const configuration = vscode.workspace.getConfiguration();
  vi.spyOn(configuration, 'get').mockImplementation((key): unknown => settings[key]);
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue(configuration);
  vi.spyOn(Connection, 'create').mockImplementation(options =>
    createConnection({ ...options, connectionOptions: { version: '67.0' } })
  );
  vi.spyOn(Connection.prototype, 'retrieveMaxApiVersion').mockResolvedValue('67.0');
  vi.spyOn(Connection.prototype, 'request').mockImplementation(function (this: Connection, options) {
    const url = decodeURIComponent(typeof options === 'string' ? options : options.url).replaceAll('+', ' ');
    const records = url.includes('FROM SourceMember')
      ? sourceMembers
      : [{ Id: '005000000000001', Username: this.getUsername() }];
    return Object.assign(Promise.resolve({ totalSize: records.length, done: true, records }), {
      stream: () => {
        throw new Error('JSON identity transport only');
      }
    });
  });
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: root, name: 'operation', index: 0 }]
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
  let cancelRequested = false;
  let cancelListener: (() => void) | undefined;
  let listenerDisposals = 0;
  vi.mocked(vscode.window.withProgress).mockImplementation((_options, task) =>
    Promise.resolve(
      task(
        { report: () => undefined },
        {
          get isCancellationRequested() {
            return cancelRequested;
          },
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
  return {
    tracksSource,
    withApexClass,
    root,
    classes,
    source,
    orgId,
    requestCancel: () => {
      cancelRequested = true;
      cancelListener?.();
    },
    listenerDisposals: () => listenerDisposals
  };
};

const initialize = Effect.fn('MetadataOperationTest.initialize')(function* ({
  tracksSource,
  withApexClass,
  ...workspace
}: Awaited<ReturnType<typeof setup>>) {
  const connection = yield* ConnectionService.use(service => service.getConnection());
  // Source tracking reads the asynchronously enriched capability, as it did before migration.
  const targetOrg = yield* TargetOrgRef;
  yield* SubscriptionRef.changes(targetOrg).pipe(
    Stream.filter(org => org.tracksSource === tracksSource),
    Stream.runHead
  );
  const components: ComponentSet = yield* withApexClass
    ? ComponentSetService.use(service => service.getComponentSetFromUris([workspace.source]))
    : MetadataRetrieveService.use(service => service.buildComponentSet([{ type: 'ApexClass', fullName: 'Remote' }]));
  return { ...workspace, connection, components };
});

export class MetadataOperationFixture extends Context.Service<
  MetadataOperationFixture,
  Effect.Success<ReturnType<typeof initialize>>
>()('MetadataOperationFixture') {}

export const metadataOperationFixtureLayer = (options: FixtureOptions = {}) =>
  Layer.unwrap(
    Effect.acquireRelease(
      Effect.promise(() => prepareWorkspace(options)),
      fixture => Effect.promise(fixture.dispose)
    ).pipe(
      Effect.map(({ workspace }) =>
        Layer.effect(MetadataOperationFixture, initialize(workspace)).pipe(Layer.provideMerge(graph))
      )
    )
  );

/** Actual Node SDK graph and disk, with only VS Code hosting and Salesforce transport supplied by the test. */
export const createMetadataOperationTest = async (options: FixtureOptions = {}) => {
  const { dispose: disposeWorkspace, workspace } = await prepareWorkspace(options);
  const runtime = ManagedRuntime.make(graph);
  const dispose = async () => {
    try {
      await runtime.dispose();
    } finally {
      await disposeWorkspace();
    }
  };
  try {
    return { ...(await runtime.runPromise(initialize(workspace))), runtime, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
};
