/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TypeInventory } from './orgCatalogInternalTypes.js';
import {
  type OrgId,
  FOLDERED_METADATA_TYPES,
  MetadataDescribeService,
  MetadataRegistryService,
  OrgMetadataComponentReference
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { componentIdentity, findInventoryComponent, typeCacheKey } from './orgCatalogKeys.js';
import { mergeInventory, projectChildren } from './orgCatalogProjection.js';
import { OrgCatalogState } from './orgCatalogState.js';
import { OrgCatalogWorkspace } from './orgCatalogWorkspace.js';

const makeOrgCatalogInventory = Effect.gen(function* () {
  const [state, workspace, registry, metadataDescribeService] = yield* Effect.all([
    OrgCatalogState,
    OrgCatalogWorkspace,
    MetadataRegistryService,
    MetadataDescribeService
  ]);
  const loadType = Effect.fn('OrgCatalogInventory.loadType')(function* (
    orgId: OrgId,
    xmlName: string,
    requestedReference?: OrgMetadataComponentReference
  ) {
    yield* state.ensureHydrated(orgId);
    const key = typeCacheKey(orgId, xmlName);
    const cached = yield* state.getInventory(orgId, xmlName);
    if (cached?.complete) return cached;
    const semaphore = yield* state.getInventorySemaphore(key);
    return yield* Effect.gen(function* () {
      const coalesced = yield* state.getInventory(orgId, xmlName);
      if (coalesced?.complete) return coalesced;
      const restored = yield* state.getPersistedInventory(orgId, xmlName);
      const restoreComplete = isNotUndefined(restored) && restored.complete !== false;
      const restoresRequestedComponent =
        requestedReference !== undefined &&
        restored?.components.some(component => component.fullName === requestedReference.fullName);
      const restoredInventory = !isNotUndefined(restored)
        ? undefined
        : restoreComplete || restoresRequestedComponent
          ? { components: restored.components, folders: restored.folders }
          : undefined;
      const listOrgComponents =
        restoredInventory !== undefined
          ? Effect.succeed(restoredInventory)
          : Match.value(FOLDERED_METADATA_TYPES.has(xmlName)).pipe(
              Match.when(true, () =>
                Effect.gen(function* () {
                  const folders = yield* metadataDescribeService.listMetadataFolders(xmlName, orgId);
                  const folderComponents = yield* Effect.all(
                    folders.map(folder => metadataDescribeService.listMetadata(xmlName, folder.fullName, orgId)),
                    { concurrency: 10 }
                  );
                  return { components: folderComponents.flat(), folders };
                })
              ),
              Match.orElse(() =>
                metadataDescribeService
                  .listMetadata(xmlName, undefined, orgId)
                  .pipe(Effect.map(components => ({ components, folders: [] })))
              )
            );
      const [orgListing, workspaceInventory] = yield* Effect.all(
        [listOrgComponents, workspace.scanWorkspaceInventory(xmlName)],
        { concurrency: 'unbounded' }
      );
      const observedAt = restoreComplete ? restored.observedAt : DateTime.formatIso(yield* DateTime.now);
      const inventory = {
        observedAt,
        complete: restored?.complete ?? true,
        components: yield* mergeInventory({
          orgId,
          xmlName,
          orgComponents: orgListing.components,
          workspaceUris: workspaceInventory.components,
          workspacePresenceAvailable: workspaceInventory.workspacePresenceAvailable,
          workspaceNamespace: workspaceInventory.namespace,
          observedAt
        }).pipe(Effect.provideService(MetadataRegistryService, registry)),
        componentIdentityOrder: Arr.dedupe(
          orgListing.components.map(component =>
            componentIdentity(
              { xmlName, fullName: component.fullName },
              'namespacePrefix' in component ? (component.namespacePrefix ?? null) : null
            )
          )
        ),
        workspacePresenceAvailable: workspaceInventory.workspacePresenceAvailable,
        folders: HashMap.fromIterable(orgListing.folders.map(folder => [folder.fullName, folder] as const)),
        folderFullNameOrder: Arr.dedupe(orgListing.folders.map(folder => folder.fullName))
      } satisfies TypeInventory;
      yield* state.setInventory(orgId, xmlName, inventory);
      if (!restoreComplete) yield* state.queuePersist(orgId);
      return inventory;
    }).pipe(semaphore.withPermits(1));
  });

  const getEntry = Effect.fn('OrgCatalogInventory.getEntry')(function* (
    orgId: OrgId,
    reference: OrgMetadataComponentReference
  ) {
    const cached = yield* state.getInventory(orgId, reference.xmlName);
    const inventory =
      cached && findInventoryComponent(cached.components, reference)
        ? cached
        : yield* loadType(orgId, reference.xmlName, reference);
    return (
      findInventoryComponent(inventory.components, reference) ??
      (yield* projectChildren(
        orgId,
        reference.xmlName,
        reference.fullName.split('/').slice(0, -1).join('/') || undefined,
        inventory
      ).pipe(Effect.provideService(MetadataRegistryService, registry))).find(
        entry =>
          Schema.is(OrgMetadataComponentReference)(entry.reference) && entry.reference.fullName === reference.fullName
      )
    );
  });

  const getCachedInventory = Effect.fn('OrgCatalogInventory.getCachedInventory')((orgId: OrgId, xmlName: string) =>
    state.getInventory(orgId, xmlName)
  );

  return {
    getCachedInventory,
    getEntry,
    loadType
  } as const;
});

export class OrgCatalogInventory extends Context.Service<
  OrgCatalogInventory,
  Effect.Success<typeof makeOrgCatalogInventory>
>()('@salesforce/vscode-services/internal/OrgCatalogInventory') {}
export const OrgCatalogInventoryLayer = Layer.effect(OrgCatalogInventory, makeOrgCatalogInventory);
