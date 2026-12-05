/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import coreFs from '@salesforce/core/fs';
import { OrgId } from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';
import * as TestClock from 'effect/testing/TestClock';
import type * as FsPromises from 'node:fs/promises';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { FsServiceLayer } from '../../../src/vscode/fsService.js';
import type { MetadataTypeObservation } from '../../../src/orgCatalog/orgCatalogInternalTypes.js';
import { OrgCatalogState, OrgCatalogStateLayer } from '../../../src/orgCatalog/orgCatalogState.js';
import {
  OrgMetadataCatalogStore,
  OrgMetadataCatalogStoreLayer
} from '../../../src/orgCatalog/orgMetadataCatalogStore.js';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { WorkspaceServiceLayer } from '../../../src/vscode/workspaceService.js';
import { installVscodeFs } from '../support/vscodeFs.js';

const originalFs = coreFs.fs;
const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const otherOrgId = Schema.decodeUnknownSync(OrgId)('00D000000000002');
const observation = (xmlName: string): MetadataTypeObservation => ({
  xmlName,
  directoryName: xmlName.toLowerCase(),
  inFolder: false,
  metaFile: true,
  childXmlNames: [],
  observedAt: '2026-10-30T00:00:00.000Z'
});
const storeGraph = OrgMetadataCatalogStoreLayer.pipe(
  Layer.provideMerge(Layer.mergeAll(FsServiceLayer, WorkspaceServiceLayer)),
  Layer.provide(Layer.succeed(WebFileSystemProvider, { get: () => undefined }))
);
const graph = OrgCatalogStateLayer.pipe(Layer.provideMerge(storeGraph), Layer.provideMerge(TestClock.layer()));
beforeEach(async () => {
  vi.stubEnv('FORCE_MEMFS', 'true');
  vi.stubEnv('ESBUILD_PLATFORM', 'web');
  coreFs.setFs(coreFs.getVirtualFs());
  installVscodeFs(coreFs.fs.promises as typeof FsPromises);
  await coreFs.fs.promises.mkdir('/v4-state', { recursive: true });
  await coreFs.fs.promises.writeFile('/v4-state/sfdx-project.json', '{}');
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri: URI.parse('memfs:/v4-state'), name: 'state', index: 0 }]
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  coreFs.setFs(originalFs);
  vi.unstubAllEnvs();
});

it.each(['type', 'org', 'workspace'] as const)('advances inventory snapshots after %s invalidation', async mode => {
  const runtime = ManagedRuntime.make(graph);
  try {
    const state = await runtime.runPromise(OrgCatalogState);
    const before = await runtime.runPromise(state.getHierarchyGeneration(orgId));
    if (mode === 'type') await runtime.runPromise(state.invalidateTypes(orgId, new Set(['ApexClass'])));
    else if (mode === 'org') await runtime.runPromise(state.invalidateOrgInventories(orgId));
    else await runtime.runPromise(state.invalidateWorkspaceInventories(orgId));
    expect(await runtime.runPromise(state.getHierarchyGeneration(orgId))).toBeGreaterThan(before);
  } finally {
    await runtime.dispose();
  }
});

it('flushes one change at the existing debounce deadline without needing a second queue message', async () => {
  const runtime = ManagedRuntime.make(graph);
  const saved = Promise.withResolvers<void>();
  const fs = coreFs.fs.promises as typeof FsPromises;
  vi.mocked(vscode.workspace.fs.rename).mockImplementation(async (source, target) => {
    await fs.rename(source.path, target.path);
    saved.resolve();
  });
  try {
    const state = await runtime.runPromise(OrgCatalogState);
    const store = await runtime.runPromise(OrgMetadataCatalogStore);
    await runtime.runPromise(state.setMetadataTypes(orgId, [observation('ApexClass')]));
    await runtime.runPromise(state.queuePersist(orgId));
    await runtime.runPromise(TestClock.adjust(Duration.millis(249)));
    expect(vscode.workspace.fs.rename).not.toHaveBeenCalled();
    await runtime.runPromise(TestClock.adjust(Duration.millis(1)));
    await saved.promise;
    expect((await runtime.runPromise(store.load(orgId)))?.metadataTypes[0]?.xmlName).toBe('ApexClass');
    await runtime.dispose();
    expect(vscode.workspace.fs.rename).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it('settles an in-flight save then flushes newer dirty changes before disposal returns', async () => {
  const runtime = ManagedRuntime.make(graph);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fs = coreFs.fs.promises as typeof FsPromises;
  vi.mocked(vscode.workspace.fs.rename).mockImplementationOnce(async (source, target) => {
    entered.resolve();
    await release.promise;
    await fs.rename(source.path, target.path);
  });
  try {
    const state = await runtime.runPromise(OrgCatalogState);
    const store = await runtime.runPromise(OrgMetadataCatalogStore);
    const uri = await runtime.runPromise(store.getSnapshotUri(orgId));
    await runtime.runPromise(state.setMetadataTypes(orgId, [observation('ApexClass')]));
    await runtime.runPromise(state.queuePersist(orgId));
    await runtime.runPromise(TestClock.adjust(Duration.millis(250)));
    await entered.promise;
    await runtime.runPromise(state.setMetadataTypes(orgId, [observation('ApexTrigger')]));
    await runtime.runPromise(state.queuePersist(orgId));
    const closed = vi.fn<() => void>();
    const disposing = runtime.dispose().then(closed);
    await Promise.resolve();
    expect(closed).not.toHaveBeenCalled();
    release.resolve();
    await disposing;
    const saved: unknown = JSON.parse(String(await coreFs.fs.promises.readFile(uri.path, 'utf8')));
    expect(saved).toMatchObject({ metadataTypes: [{ xmlName: 'ApexTrigger' }] });
    expect(vscode.workspace.fs.rename).toHaveBeenCalledTimes(2);
  } finally {
    release.resolve();
    await runtime.dispose();
  }
});

it('hydrates separate org partitions and survives closing dirty volatile state without a workspace', async () => {
  const runtime = ManagedRuntime.make(graph);
  try {
    const store = await runtime.runPromise(OrgMetadataCatalogStore);
    const state = await runtime.runPromise(OrgCatalogState);
    for (const [id, xmlName] of [
      [orgId, 'ApexClass'],
      [otherOrgId, 'ApexTrigger']
    ] as const) {
      await runtime.runPromise(
        store.save({
          version: 2,
          orgId: id,
          writtenAt: '',
          generation: 1,
          inventory: [],
          sobjects: { descriptions: [] },
          tracking: [],
          metadataTypes: [observation(xmlName)],
          metadataListings: []
        })
      );
      await runtime.runPromise(state.ensureHydrated(id));
    }
    expect((await runtime.runPromise(state.getMetadataTypes(orgId)))?.[0]?.xmlName).toBe('ApexClass');
    expect((await runtime.runPromise(state.getMetadataTypes(otherOrgId)))?.[0]?.xmlName).toBe('ApexTrigger');
    Object.defineProperty(vscode.workspace, 'workspaceFolders', { configurable: true, value: [] });
    await runtime.runPromise(state.queuePersist(orgId));
  } finally {
    await runtime.dispose();
  }
});
