/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import coreFs from '@salesforce/core/fs';
import { OrgId, type OrgSObjectDescription, type OrgSObjectSummary } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import type * as FsPromises from 'node:fs/promises';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { FsServiceLayer } from '../../../src/vscode/fsService.js';
import type {
  MetadataListingObservation,
  MetadataTypeObservation
} from '../../../src/orgCatalog/orgCatalogInternalTypes.js';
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
const graph = OrgCatalogStateLayer.pipe(Layer.provideMerge(storeGraph));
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

it.layer(graph, { buildPerTest: true })(effectTest => {
  describe('cache change detection', () => {
    effectTest.effect.each([false, true])(
      'compares SObject lists structurally (stored undefined: %s)',
      (explicitUndefined, { expect }) =>
        Effect.gen(function* () {
          const summaries: readonly OrgSObjectSummary[] = ['Account', 'Contact'].map(name => ({
            name,
            orgId,
            observedAt: '2026-10-30T00:00:00.000Z',
            provenance: 'rest-api',
            custom: false,
            queryable: true,
            ...(explicitUndefined ? { remoteLastModifiedDate: undefined } : {})
          }));
          const state = yield* OrgCatalogState;
          expect(yield* state.setSObjectList(orgId, summaries)).toBe(true);
          expect(yield* state.setSObjectList(orgId, structuredClone(summaries))).toBe(false);
          const reorderedKeys = summaries.map(({ name, ...rest }) => ({ ...rest, name }));
          expect(yield* state.setSObjectList(orgId, reorderedKeys)).toBe(false);
          const undefinedFields = summaries.map(({ remoteLastModifiedDate: _, ...rest }) => ({
            ...rest,
            ...(!explicitUndefined ? { remoteLastModifiedDate: undefined } : {})
          }));
          expect(yield* state.setSObjectList(orgId, undefinedFields)).toBe(false);
          expect(yield* state.getSObjectList(orgId)).toBe(summaries);

          const reordered = summaries.toReversed();
          expect(yield* state.setSObjectList(orgId, reordered)).toBe(true);
          expect(yield* state.getSObjectList(orgId)).toBe(reordered);
          const changed = reordered.map(summary => ({ ...summary, queryable: false }));
          expect(yield* state.setSObjectList(orgId, changed)).toBe(true);
          expect(yield* state.getSObjectList(orgId)).toBe(changed);
        })
    );

    effectTest.effect.each([false, true])(
      'compares SObject descriptions structurally (undefined: %s)',
      (explicitUndefined, { expect }) =>
        Effect.gen(function* () {
          const description: OrgSObjectDescription = {
            name: 'Account',
            label: 'Account',
            custom: false,
            queryable: true,
            fields: [],
            childRelationships: ['Contact', 'Opportunity'].map(childSObject => ({
              childSObject,
              field: 'AccountId',
              relationshipName: childSObject
            })),
            orgId,
            observedAt: '2026-10-30T00:00:00.000Z',
            provenance: 'rest-api',
            ...(explicitUndefined ? { remoteLastModifiedDate: undefined } : {})
          };
          const state = yield* OrgCatalogState;
          expect(yield* state.setSObjectDescription(orgId, description)).toBe(true);
          expect(yield* state.setSObjectDescription(orgId, structuredClone(description))).toBe(false);
          const { name, childRelationships, remoteLastModifiedDate: _, ...rest } = description;
          const reorderedKeys = {
            ...rest,
            childRelationships: childRelationships.map(({ childSObject, ...relationship }) => ({
              ...relationship,
              childSObject
            })),
            name,
            ...(!explicitUndefined ? { remoteLastModifiedDate: undefined } : {})
          };
          expect(yield* state.setSObjectDescription(orgId, reorderedKeys)).toBe(false);
          expect(yield* state.getSObjectDescription(orgId, name)).toBe(description);

          const reordered = { ...description, childRelationships: childRelationships.toReversed() };
          expect(yield* state.setSObjectDescription(orgId, reordered)).toBe(true);
          expect(yield* state.getSObjectDescription(orgId, name)).toBe(reordered);
          const changed = { ...reordered, label: 'Accounts' };
          expect(yield* state.setSObjectDescription(orgId, changed)).toBe(true);
          expect(yield* state.getSObjectDescription(orgId, name)).toBe(changed);
        })
    );

    effectTest.effect.each([false, true])(
      'compares metadata types structurally (stored undefined: %s)',
      (explicitUndefined, { expect }) =>
        Effect.gen(function* () {
          const types = ['CustomObject', 'ApexClass'].map(xmlName => ({
            ...observation(xmlName),
            childXmlNames: ['CustomField', 'ValidationRule'],
            ...(explicitUndefined ? { suffix: undefined } : {})
          }));
          const state = yield* OrgCatalogState;
          expect(yield* state.setMetadataTypes(orgId, types)).toBe(true);
          expect(yield* state.setMetadataTypes(orgId, structuredClone(types))).toBe(false);
          const reorderedKeys = types.map(({ xmlName, suffix: _, ...rest }) => ({
            ...rest,
            xmlName,
            ...(!explicitUndefined ? { suffix: undefined } : {})
          }));
          expect(yield* state.setMetadataTypes(orgId, reorderedKeys)).toBe(false);
          expect(yield* state.getMetadataTypes(orgId)).toBe(types);

          const reordered = types.toReversed();
          expect(yield* state.setMetadataTypes(orgId, reordered)).toBe(true);
          expect(yield* state.getMetadataTypes(orgId)).toBe(reordered);
          const reorderedChildren = reordered.map(type => ({
            ...type,
            childXmlNames: type.childXmlNames.toReversed()
          }));
          expect(yield* state.setMetadataTypes(orgId, reorderedChildren)).toBe(true);
          expect(yield* state.getMetadataTypes(orgId)).toBe(reorderedChildren);
          const changed = reorderedChildren.map(type => ({ ...type, observedAt: '2026-10-31T00:00:00.000Z' }));
          expect(yield* state.setMetadataTypes(orgId, changed)).toBe(true);
          expect(yield* state.getMetadataTypes(orgId)).toBe(changed);
        })
    );

    effectTest.effect.each([false, true])(
      'compares metadata listings structurally (stored undefined: %s)',
      (explicitUndefined, { expect }) =>
        Effect.gen(function* () {
          const listing: MetadataListingObservation = {
            xmlName: 'ApexClass',
            observedAt: '2026-10-30T00:00:00.000Z',
            components: ['First', 'Second'].map(fullName => ({
              fullName,
              fileName: `classes/${fullName}.cls`,
              ...(explicitUndefined ? { namespacePrefix: undefined } : {})
            })),
            ...(explicitUndefined ? { folder: undefined } : {})
          };
          const state = yield* OrgCatalogState;
          expect(yield* state.setMetadataListing(orgId, listing)).toBe(true);
          expect(yield* state.setMetadataListing(orgId, structuredClone(listing))).toBe(false);
          const { xmlName, folder: _folder, ...rest } = listing;
          const reorderedKeys = {
            ...rest,
            components: listing.components.map(({ fullName, namespacePrefix: _namespacePrefix, ...component }) => ({
              ...component,
              fullName,
              ...(!explicitUndefined ? { namespacePrefix: undefined } : {})
            })),
            xmlName,
            ...(!explicitUndefined ? { folder: undefined } : {})
          };
          expect(yield* state.setMetadataListing(orgId, reorderedKeys)).toBe(false);
          expect(yield* state.getMetadataListing(orgId, xmlName)).toBe(listing);

          const reordered = { ...listing, components: listing.components.toReversed() };
          expect(yield* state.setMetadataListing(orgId, reordered)).toBe(true);
          expect(yield* state.getMetadataListing(orgId, xmlName)).toBe(reordered);
          const changed = {
            ...reordered,
            components: reordered.components.map(component => ({ ...component, namespacePrefix: 'package' }))
          };
          expect(yield* state.setMetadataListing(orgId, changed)).toBe(true);
          expect(yield* state.getMetadataListing(orgId, xmlName)).toBe(changed);
          expect(yield* state.setMetadataListing(orgId, reordered)).toBe(true);
          expect(yield* state.getMetadataListing(orgId, xmlName)).toBe(reordered);
        })
    );
  });

  effectTest.effect.each(['type', 'org', 'workspace'] as const)(
    'advances inventory snapshots after %s invalidation',
    (mode, { expect }) =>
      Effect.gen(function* () {
        const state = yield* OrgCatalogState;
        const before = yield* state.getHierarchyGeneration(orgId);
        if (mode === 'type') yield* state.invalidateTypes(orgId, new Set(['ApexClass']));
        else if (mode === 'org') yield* state.invalidateOrgInventories(orgId);
        else yield* state.invalidateWorkspaceInventories(orgId);
        expect(yield* state.getHierarchyGeneration(orgId)).toBeGreaterThan(before);
      })
  );

  effectTest.effect(
    'flushes one change at the existing debounce deadline without needing a second queue message',
    ({ expect, onTestFinished }) =>
      Effect.gen(function* () {
        const saved = Promise.withResolvers<void>();
        const fs = coreFs.fs.promises as typeof FsPromises;
        vi.mocked(vscode.workspace.fs.rename).mockImplementation(async (source, target) => {
          await fs.rename(source.path, target.path);
          saved.resolve();
        });
        const state = yield* OrgCatalogState;
        const store = yield* OrgMetadataCatalogStore;
        yield* state.setMetadataTypes(orgId, [observation('ApexClass')]);
        yield* state.queuePersist(orgId);
        yield* TestClock.adjust(Duration.millis(249));
        expect(vscode.workspace.fs.rename).not.toHaveBeenCalled();
        yield* TestClock.adjust(Duration.millis(1));
        yield* Effect.promise(() => saved.promise);
        expect((yield* store.load(orgId))?.metadataTypes[0]?.xmlName).toBe('ApexClass');
        onTestFinished(() => expect(vscode.workspace.fs.rename).toHaveBeenCalledTimes(1));
      })
  );

  effectTest.effect(
    'hydrates separate org partitions and survives closing dirty volatile state without a workspace',
    ({ expect }) =>
      Effect.gen(function* () {
        const store = yield* OrgMetadataCatalogStore;
        const state = yield* OrgCatalogState;
        yield* Effect.forEach(
          [
            [orgId, 'ApexClass'],
            [otherOrgId, 'ApexTrigger']
          ] as const,
          ([id, xmlName]) =>
            store
              .save({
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
              .pipe(Effect.andThen(() => state.ensureHydrated(id))),
          { discard: true }
        );
        expect((yield* state.getMetadataTypes(orgId))?.[0]?.xmlName).toBe('ApexClass');
        expect((yield* state.getMetadataTypes(otherOrgId))?.[0]?.xmlName).toBe('ApexTrigger');
        Object.defineProperty(vscode.workspace, 'workspaceFolders', { configurable: true, value: [] });
        yield* state.queuePersist(orgId);
      })
  );
});

it.layer(storeGraph, { buildPerTest: true })(effectTest => {
  effectTest.effect(
    'settles an in-flight save then flushes newer dirty changes before disposal returns',
    ({ expect }) =>
      Effect.gen(function* () {
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const fs = coreFs.fs.promises as typeof FsPromises;
        vi.mocked(vscode.workspace.fs.rename).mockImplementationOnce(async (source, target) => {
          entered.resolve();
          await release.promise;
          await fs.rename(source.path, target.path);
        });
        // Close the state scope during the test so we can observe the in-flight save and final flush.
        const stateScope = yield* Scope.fork(yield* Scope.Scope);
        const state = Context.get(yield* Layer.buildWithScope(OrgCatalogStateLayer, stateScope), OrgCatalogState);
        yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
        const store = yield* OrgMetadataCatalogStore;
        const uri = yield* store.getSnapshotUri(orgId);
        yield* state.setMetadataTypes(orgId, [observation('ApexClass')]);
        yield* state.queuePersist(orgId);
        yield* TestClock.adjust(Duration.millis(250));
        yield* Effect.promise(() => entered.promise);
        yield* state.setMetadataTypes(orgId, [observation('ApexTrigger')]);
        yield* state.queuePersist(orgId);
        const closed = vi.fn<() => void>();
        const disposing = yield* Scope.close(stateScope, Exit.void).pipe(
          Effect.tap(() => Effect.sync(closed)),
          Effect.forkChild({ startImmediately: true })
        );
        yield* Effect.promise(() => Promise.resolve()).pipe(
          Effect.tap(() => Effect.sync(() => expect(closed).not.toHaveBeenCalled())),
          Effect.ensuring(Effect.sync(release.resolve))
        );
        yield* Fiber.join(disposing);
        const saved: unknown = JSON.parse(String(yield* Effect.promise(() => fs.readFile(uri.path, 'utf8'))));
        expect(saved).toMatchObject({ metadataTypes: [{ xmlName: 'ApexTrigger' }] });
        expect(vscode.workspace.fs.rename).toHaveBeenCalledTimes(2);
      })
  );
});
