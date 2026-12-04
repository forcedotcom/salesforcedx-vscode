/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TypeInventory } from './orgCatalogInternalTypes.js';
import {
  type OrgId,
  type OrgMetadataCatalogInternalEntry as OrgMetadataCatalogEntry,
  MetadataDescribeService,
  MetadataRegistryService,
  TransmogrifierService,
  documentUri,
  OrgMetadataComponentReference,
  type OrgMetadataReference
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { OrgCatalogInventory } from './orgCatalogInventory.js';
import { findInventoryComponent } from './orgCatalogKeys.js';
import { projectChildren } from './orgCatalogProjection.js';
import { OrgCatalogState } from './orgCatalogState.js';
import { OrgCatalogWorkspace } from './orgCatalogWorkspace.js';

const loadedChildrenKey = (orgId: OrgId, reference: OrgMetadataReference): string =>
  `${orgId}\0${reference.xmlName ?? ''}\0${reference.fullName ?? ''}`;

type LoadedProjection = {
  readonly generation: number;
  readonly children: readonly OrgMetadataCatalogEntry[];
};

const emptyCustomFieldInventory: TypeInventory = {
  observedAt: '1970-01-01T00:00:00.000Z',
  complete: false,
  components: HashMap.empty(),
  componentIdentityOrder: [],
  folders: HashMap.empty(),
  folderFullNameOrder: []
};

const makeOrgCatalogTreeProjection = Effect.gen(function* () {
  const [inventories, state, workspace, registry, metadataDescribeService, transmogrifier] = yield* Effect.all([
    OrgCatalogInventory,
    OrgCatalogState,
    OrgCatalogWorkspace,
    MetadataRegistryService,
    MetadataDescribeService,
    TransmogrifierService
  ]);
  const loadedChildren = yield* Ref.make<HashMap.HashMap<string, LoadedProjection>>(HashMap.empty());
  const getCustomFieldChildren = Effect.fn('OrgCatalogTreeProjection.getCustomFieldChildren')(function* (
    orgId: OrgId,
    objectEntry: OrgMetadataCatalogEntry,
    cacheOnly = false
  ) {
    if (!Schema.is(OrgMetadataComponentReference)(objectEntry.reference)) return [];
    const objectApiName = objectEntry.namespacePrefix
      ? `${objectEntry.namespacePrefix}__${objectEntry.reference.fullName}`
      : objectEntry.reference.fullName;
    yield* state.ensureHydrated(orgId);
    const [cachedFieldInventory, persistedFieldInventory, existingDescription] = yield* Effect.all([
      state.getInventory(orgId, 'CustomField'),
      state.getPersistedInventory(orgId, 'CustomField'),
      state.getSObjectDescription(orgId, objectApiName)
    ]);
    if (cacheOnly && !(cachedFieldInventory?.complete || persistedFieldInventory?.complete)) return [];
    const fieldInventory = yield* inventories
      .loadType(orgId, 'CustomField')
      .pipe(
        Effect.catchTag('ListMetadataError', error =>
          Effect.logWarning('Failed to list CustomField inventory', error).pipe(Effect.as(emptyCustomFieldInventory))
        )
      );
    const acquireDescription = Effect.suspend(() =>
      metadataDescribeService.describeCustomObject(objectApiName, orgId)
    ).pipe(
      Effect.flatMap(transmogrifier.toMinimalSObject),
      Effect.zipWith(DateTime.now, (sobject, now) => ({
        ...sobject,
        orgId,
        observedAt: DateTime.formatIso(now),
        provenance: 'rest-api' as const
      }))
    );
    const cachedDescription = existingDescription ?? (cacheOnly ? undefined : yield* acquireDescription);
    const describedObject =
      cachedDescription &&
      !cacheOnly &&
      fieldInventory.complete &&
      Date.parse(fieldInventory.observedAt) > Date.parse(cachedDescription.observedAt)
        ? yield* metadataDescribeService.invalidateSObjectDescribe(objectApiName, orgId).pipe(
            Effect.andThen(metadataDescribeService.describeCustomObject(objectApiName, orgId)),
            Effect.flatMap(transmogrifier.toMinimalSObject),
            Effect.zipWith(DateTime.now, (sobject, now) => ({
              ...sobject,
              orgId,
              observedAt: DateTime.formatIso(now),
              provenance: 'rest-api' as const
            })),
            Effect.catch(error =>
              Effect.logWarning('Failed to refresh stale SObject description', error).pipe(Effect.as(cachedDescription))
            )
          )
        : cachedDescription;
    const parentNames = new Set([objectEntry.reference.fullName, objectApiName]);
    const inventoryFields = HashMap.toValues(fieldInventory.components).filter(entry => {
      if (!Schema.is(OrgMetadataComponentReference)(entry.reference)) return false;
      const separator = entry.reference.fullName.lastIndexOf('.');
      return separator > 0 && parentNames.has(entry.reference.fullName.slice(0, separator));
    });
    const describedFields = describedObject?.fields.filter(field => field.custom) ?? [];
    const describedByName = describedFields.reduce(
      (byName, field) =>
        objectEntry.namespacePrefix
          ? pipe(
              byName,
              HashMap.set(field.name, field),
              HashMap.set(field.name.replace(`${objectEntry.namespacePrefix}__`, ''), field)
            )
          : HashMap.set(byName, field.name, field),
      HashMap.empty<string, (typeof describedFields)[number]>()
    );
    const toFieldDetails = (field: (typeof describedFields)[number], name: string) => ({
      name,
      type: field.type,
      length: field.length,
      relationshipName: field.relationshipName,
      scale: field.scale,
      precision: field.precision
    });
    const inventoryEntries = inventoryFields.map(entry => {
      const fullName = entry.reference.fullName!;
      const fieldName = fullName.slice(fullName.lastIndexOf('.') + 1);
      const unqualifiedName = objectEntry.namespacePrefix
        ? fieldName.replace(`${objectEntry.namespacePrefix}__`, '')
        : fieldName;
      const described = HashMap.get(describedByName, fieldName).pipe(
        Option.orElse(() => HashMap.get(describedByName, unqualifiedName)),
        Option.getOrUndefined
      );
      return {
        ...entry,
        name: unqualifiedName,
        namespacePrefix: objectEntry.namespacePrefix,
        ...(described ? { field: toFieldDetails(described, unqualifiedName) } : {})
      } satisfies OrgMetadataCatalogEntry;
    });
    const inventoriedFullNames = new Set(inventoryFields.map(entry => entry.reference.fullName));
    const describedOnlyEntries = yield* Effect.forEach(
      describedFields,
      field =>
        Effect.gen(function* () {
          const unqualifiedName = objectEntry.namespacePrefix
            ? field.name.replace(`${objectEntry.namespacePrefix}__`, '')
            : field.name;
          const candidates = [
            `${objectEntry.reference.fullName}.${field.name}`,
            `${objectEntry.reference.fullName}.${unqualifiedName}`
          ];
          const fullName =
            candidates.find(candidate =>
              findInventoryComponent(fieldInventory.components, { xmlName: 'CustomField', fullName: candidate })
            ) ?? candidates[0];
          if (inventoriedFullNames.has(fullName)) return [];
          const existing = findInventoryComponent(fieldInventory.components, { xmlName: 'CustomField', fullName });
          return [
            {
              ...(existing ?? {
                orgId,
                observedAt: DateTime.formatIso(yield* DateTime.now),
                provenance: 'rest-api' as const,
                reference: { xmlName: 'CustomField', fullName },
                documentUri: yield* documentUri({
                  orgId,
                  xmlName: 'CustomField',
                  fullName
                }).pipe(Effect.provideService(MetadataRegistryService, registry)),
                kind: 'component' as const,
                inOrg: true,
                inWorkspace: false,
                ...(fieldInventory.workspacePresenceAvailable === false ? { workspacePresenceAvailable: false } : {})
              }),
              name: unqualifiedName,
              namespacePrefix: objectEntry.namespacePrefix,
              field: toFieldDetails(field, unqualifiedName)
            } satisfies OrgMetadataCatalogEntry
          ];
        }),
      { concurrency: 'unbounded' }
    ).pipe(Effect.map(entries => entries.flat()));
    return [...inventoryEntries, ...describedOnlyEntries].toSorted((left, right) =>
      left.name.localeCompare(right.name)
    );
  });

  const loadRootTypes = Effect.fn('OrgCatalogTreeProjection.loadRootTypes')(function* (orgId: OrgId) {
    const [metadataTypes, workspaceTypeInventory] = yield* Effect.all(
      [metadataDescribeService.describe(orgId), workspace.getWorkspaceMetadataTypes(orgId)],
      { concurrency: 'unbounded' }
    );
    const workspaceTypes = workspaceTypeInventory.types;
    const orgTypes = new Set(metadataTypes.map(type => type.xmlName));
    return yield* Effect.forEach(
      Arr.dedupe([...orgTypes, ...workspaceTypes]),
      xmlName =>
        documentUri({ orgId, xmlName, fullName: '__type__' }).pipe(
          Effect.provideService(MetadataRegistryService, registry),
          Effect.zipWith(DateTime.now, (uri, now) => ({
            orgId,
            observedAt: DateTime.formatIso(now),
            provenance:
              orgTypes.has(xmlName) && workspaceTypes.has(xmlName)
                ? ('metadata-api+workspace' as const)
                : orgTypes.has(xmlName)
                  ? ('metadata-api' as const)
                  : ('workspace' as const),
            reference: { xmlName },
            documentUri: uri,
            name: xmlName,
            kind: 'type' as const,
            inOrg: orgTypes.has(xmlName),
            inWorkspace: workspaceTypes.has(xmlName),
            ...(workspaceTypeInventory.workspacePresenceAvailable ? {} : { workspacePresenceAvailable: false })
          }))
        ),
      { concurrency: 'unbounded' }
    ).pipe(Effect.map(entries => entries.toSorted((left, right) => left.name.localeCompare(right.name))));
  });

  const loadTypeChildren = Effect.fn('OrgCatalogTreeProjection.loadTypeChildren')(function* (
    orgId: OrgId,
    reference: OrgMetadataReference
  ) {
    const xmlName = reference.xmlName!;
    const inventory = yield* inventories.loadType(orgId, xmlName);
    const component = reference.fullName
      ? findInventoryComponent(inventory.components, { xmlName, fullName: reference.fullName })
      : undefined;
    if (component && xmlName === 'CustomObject') {
      return yield* getCustomFieldChildren(orgId, component);
    }
    const childEntries = yield* projectChildren(orgId, xmlName, reference.fullName, inventory).pipe(
      Effect.provideService(MetadataRegistryService, registry)
    );
    return yield* Effect.succeed(childEntries).pipe(
      Effect.filterOrFail(
        projectedChildren =>
          projectedChildren.length > 0 || !reference.fullName || HashMap.has(inventory.folders, reference.fullName),
        () => vscode.FileSystemError.FileNotADirectory(`${reference.xmlName}/${reference.fullName}`)
      )
    );
  });

  const getChildren = Effect.fn('OrgCatalogTreeProjection.getChildren')(function* (
    orgId: OrgId,
    reference: OrgMetadataReference = {}
  ) {
    const loadedProjection = yield* !reference.xmlName ? loadRootTypes(orgId) : loadTypeChildren(orgId, reference);
    const generation = yield* state.getHierarchyGeneration(orgId);
    yield* Ref.update(loadedChildren, current =>
      HashMap.set(current, loadedChildrenKey(orgId, reference), { children: loadedProjection, generation })
    );
    return loadedProjection;
  });

  const getChildrenCached = Effect.fn('OrgCatalogTreeProjection.getChildrenCached')(function* (
    orgId: OrgId,
    reference: OrgMetadataReference
  ) {
    const generation = yield* state.getHierarchyGeneration(orgId);
    const loaded = HashMap.get(yield* Ref.get(loadedChildren), loadedChildrenKey(orgId, reference)).pipe(
      Option.filter(projection => projection.generation === generation),
      Option.map(projection => projection.children),
      Option.getOrUndefined
    );
    if (loaded || !reference.xmlName) return loaded;
    yield* state.ensureHydrated(orgId);
    const xmlName = reference.xmlName;
    const cached = (yield* state.getInventory(orgId, xmlName)) ?? (yield* state.getPersistedInventory(orgId, xmlName));
    if (!cached?.complete) return undefined;
    const inventory = yield* inventories.loadType(orgId, xmlName);
    const component = reference.fullName
      ? findInventoryComponent(inventory.components, { xmlName, fullName: reference.fullName })
      : undefined;
    if (component && xmlName === 'CustomObject') return yield* getCustomFieldChildren(orgId, component, true);
    return yield* projectChildren(orgId, xmlName, reference.fullName, inventory).pipe(
      Effect.provideService(MetadataRegistryService, registry)
    );
  });

  const clearLoadedChildren = Effect.fn('OrgCatalogTreeProjection.clearLoadedChildren')(function* (
    orgId: OrgId,
    reference: OrgMetadataReference
  ) {
    yield* Ref.update(loadedChildren, current =>
      HashMap.filter(current, (_children, key) =>
        reference.xmlName ? !key.startsWith(`${orgId}\0${reference.xmlName}\0`) : !key.startsWith(`${orgId}\0`)
      )
    );
  });

  return {
    clearLoadedChildren,
    getChildren,
    getChildrenCached
  } as const;
});

export class OrgCatalogTreeProjection extends Context.Service<
  OrgCatalogTreeProjection,
  Effect.Success<typeof makeOrgCatalogTreeProjection>
>()('@salesforce/vscode-services/internal/OrgCatalogTreeProjection') {}
export const OrgCatalogTreeProjectionLayer = Layer.effect(OrgCatalogTreeProjection, makeOrgCatalogTreeProjection);
