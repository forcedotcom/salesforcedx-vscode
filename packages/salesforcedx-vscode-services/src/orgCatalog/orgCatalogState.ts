/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  InventoryCache,
  MetadataListingObservation,
  MetadataTypeObservation,
  PersistedInventoryCache,
  RemoteTrackingObservation,
  RemoteTrackingObservations,
  TypeInventory,
  WorkspaceTypeInventory
} from './orgCatalogInternalTypes.js';
import {
  type OrgId,
  type OrgSObjectDescription,
  type OrgSObjectSummary,
  OrgMetadataComponentReference,
  ProjectService
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Fiber from 'effect/Fiber';
import { pipe } from 'effect/Function';
import * as HashMap from 'effect/HashMap';
import * as HashSet from 'effect/HashSet';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import * as Order from 'effect/Order';
import { isNotUndefined, isObject } from 'effect/Predicate';
import * as Queue from 'effect/Queue';
import * as Record from 'effect/Record';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import { componentIdentity, metadataListingKey, sobjectDescriptionKey, typeCacheKey } from './orgCatalogKeys.js';
import {
  OrgMetadataCatalogStore,
  type OrgMetadataCatalogSnapshot,
  type PersistedTypeInventory
} from './orgMetadataCatalogStore.js';

type PersistedTrackingObservation = OrgMetadataCatalogSnapshot['tracking'][number];
type PersistedMetadataListingObservation = OrgMetadataCatalogSnapshot['metadataListings'][number];

const byXmlName = Order.mapInput(Order.String, (value: PersistedTypeInventory) => value.xmlName);
const byName = Order.mapInput(Order.String, (value: OrgSObjectDescription) => value.name);
const byMetadataIdentity = Order.combine(
  Order.mapInput(Order.String, (value: PersistedTrackingObservation) => value.xmlName),
  Order.mapInput(Order.String, (value: PersistedTrackingObservation) => value.fullName)
);
const byMetadataListing = Order.combine(
  Order.mapInput(Order.String, (value: PersistedMetadataListingObservation) => value.xmlName),
  Order.mapInput(Order.String, (value: PersistedMetadataListingObservation) => value.folder ?? '')
);
const hierarchyGenerationKey = (orgId: OrgId, xmlName?: string): string => `${orgId}\0${xmlName ?? ''}`;

/** Keep absent and undefined object fields equivalent, including after JSON cache hydration. */
export const withoutUndefinedFields = (value: unknown): unknown =>
  Match.value(value).pipe(
    Match.when(Arr.isArray, Arr.map(withoutUndefinedFields)),
    Match.when(isObject, record => pipe(record, Record.filter(isNotUndefined), Record.map(withoutUndefinedFields))),
    Match.orElse(primitive => primitive)
  );

const toPersistedInventory = (xmlName: string, value: TypeInventory): PersistedTypeInventory => ({
  xmlName,
  observedAt: value.observedAt,
  complete: value.complete,
  components: value.componentIdentityOrder.flatMap(identity =>
    pipe(
      value.components,
      HashMap.get(identity),
      Option.match({
        onNone: () => [],
        onSome: component =>
          component.inOrg
            ? [
                {
                  fullName: Schema.is(OrgMetadataComponentReference)(component.reference)
                    ? component.reference.fullName
                    : component.name,
                  ...(component.provenance === 'data-api' || component.provenance === 'tooling-api'
                    ? { provenance: component.provenance }
                    : {}),
                  namespacePrefix: component.namespacePrefix,
                  manageableState: component.manageableState,
                  fileName: component.fileName,
                  lastModifiedByName: component.lastModifiedByName,
                  lastModifiedDate: component.lastModifiedDate
                }
              ]
            : []
      })
    )
  ),
  folders: value.folderFullNameOrder.flatMap(fullName =>
    pipe(
      value.folders,
      HashMap.get(fullName),
      Option.match({
        onNone: () => [],
        onSome: folder => [folder]
      })
    )
  )
});

const makeOrgCatalogState = Effect.gen(function* () {
  const catalogStore = yield* OrgMetadataCatalogStore;
  const projectService = yield* ProjectService;
  const inventoryCache = yield* Ref.make<InventoryCache>(HashMap.empty());
  const hierarchyGenerations = yield* Ref.make<HashMap.HashMap<string, number>>(HashMap.empty());
  const persistedInventoryCache = yield* Ref.make<PersistedInventoryCache>(HashMap.empty());
  const inventorySemaphores = yield* Ref.make<HashMap.HashMap<string, Semaphore.Semaphore>>(HashMap.empty());
  const remoteTrackingCache = yield* Ref.make<HashMap.HashMap<string, RemoteTrackingObservations>>(HashMap.empty());
  const metadataTypeCache = yield* Ref.make<HashMap.HashMap<string, readonly MetadataTypeObservation[]>>(
    HashMap.empty()
  );
  const metadataListingCache = yield* Ref.make<HashMap.HashMap<string, MetadataListingObservation>>(HashMap.empty());
  const workspaceTypeCache = yield* Ref.make<HashMap.HashMap<string, WorkspaceTypeInventory>>(HashMap.empty());
  const sobjectListCache = yield* Ref.make<HashMap.HashMap<string, readonly OrgSObjectSummary[]>>(HashMap.empty());
  const sobjectDescriptionCache = yield* Ref.make<HashMap.HashMap<string, OrgSObjectDescription>>(HashMap.empty());
  const hydratedOrgIds = yield* Ref.make<HashSet.HashSet<string>>(HashSet.empty());
  const persistedGenerations = yield* Ref.make<HashMap.HashMap<string, number>>(HashMap.empty());
  const hydrateSemaphore = yield* Semaphore.make(1);
  const persistenceRequests = yield* Queue.unbounded<void>();
  const dirtyOrgIds = yield* Ref.make<HashSet.HashSet<OrgId>>(HashSet.empty());

  const persistOrg = Effect.fn('OrgCatalogState.persistOrg')(function* (orgId: OrgId) {
    // Checkpoints live in the workspace's .sf folder; outside a Salesforce project the catalog stays in memory.
    const isSalesforceProject = yield* projectService.isSalesforceProject();
    yield* Effect.annotateCurrentSpan({ orgId, isSalesforceProject });
    if (!isSalesforceProject) return;
    const [
      loadedInventory,
      restoredInventory,
      sobjectLists,
      sobjectDescriptions,
      trackingByOrg,
      metadataTypesByOrg,
      metadataListings
    ] = yield* Effect.all([
      Ref.get(inventoryCache),
      Ref.get(persistedInventoryCache),
      Ref.get(sobjectListCache),
      Ref.get(sobjectDescriptionCache),
      Ref.get(remoteTrackingCache),
      Ref.get(metadataTypeCache),
      Ref.get(metadataListingCache)
    ]);
    const inventory = HashMap.reduce(
      loadedInventory,
      HashMap.reduce(restoredInventory, HashMap.empty<string, PersistedTypeInventory>(), (restoredCache, value, key) =>
        key.startsWith(`${orgId}\0`) ? HashMap.set(restoredCache, value.xmlName, value) : restoredCache
      ),
      (current, value, key) => {
        if (!key.startsWith(`${orgId}\0`)) return current;
        const xmlName = key.slice(orgId.length + 1);
        const next = toPersistedInventory(xmlName, value);
        const previous = pipe(current, HashMap.get(xmlName), Option.getOrUndefined);
        if (!previous || value.complete) return HashMap.set(current, xmlName, next);
        const nextIdentities = new Set(
          next.components.map(component =>
            componentIdentity(
              { xmlName, fullName: component.fullName },
              'namespacePrefix' in component ? (component.namespacePrefix ?? null) : null
            )
          )
        );
        return HashMap.set(current, xmlName, {
          ...next,
          complete: previous.complete !== false || next.complete,
          components: [
            ...previous.components.filter(
              component =>
                !nextIdentities.has(
                  componentIdentity(
                    { xmlName, fullName: component.fullName },
                    'namespacePrefix' in component ? (component.namespacePrefix ?? null) : null
                  )
                )
            ),
            ...next.components
          ],
          folders: previous.folders
        });
      }
    );
    const generation = yield* Ref.modify(persistedGenerations, generations => {
      const next =
        pipe(
          generations,
          HashMap.get(orgId),
          Option.getOrElse(() => 0)
        ) + 1;
      return [next, HashMap.set(generations, orgId, next)];
    });
    const snapshot: OrgMetadataCatalogSnapshot = {
      version: 2,
      orgId,
      writtenAt: DateTime.formatIso(yield* DateTime.now),
      generation,
      inventory: pipe(inventory, HashMap.toValues, Arr.sort(byXmlName)),
      sobjects: {
        list: pipe(sobjectLists, HashMap.get(orgId), Option.getOrUndefined),
        descriptions: pipe(
          sobjectDescriptions,
          HashMap.toEntries,
          Arr.filter(([key]) => key.startsWith(`${orgId}\0`)),
          Arr.map(([, description]) => description),
          Arr.sort(byName)
        )
      },
      tracking: pipe(
        trackingByOrg,
        HashMap.get(orgId),
        Option.getOrElse(() => HashMap.empty()),
        HashMap.toValues,
        Arr.map(observation => ({
          xmlName: observation.reference.xmlName,
          fullName: observation.reference.fullName,
          signature: observation.signature
        })),
        Arr.sort(byMetadataIdentity)
      ),
      metadataTypes: [
        ...pipe(
          metadataTypesByOrg,
          HashMap.get(orgId),
          Option.getOrElse(() => [])
        )
      ],
      metadataListings: pipe(
        metadataListings,
        HashMap.toEntries,
        Arr.filter(([key]) => key.startsWith(`${orgId}\0`)),
        Arr.map(([, observation]) => observation),
        Arr.sort(byMetadataListing)
      )
    };
    yield* catalogStore
      .save(snapshot)
      .pipe(Effect.catch(error => Effect.logWarning('Failed to persist org metadata catalog', error)));
  });

  const queuePersist = Effect.fn('OrgCatalogState.queuePersist')(function* (orgId: OrgId) {
    yield* Ref.update(dirtyOrgIds, current => HashSet.add(current, orgId));
    yield* Queue.offer(persistenceRequests, undefined);
  });

  /** Atomically claims and persists an org only when it has pending catalog changes. */
  const flushOrg = Effect.fn('OrgCatalogState.flushOrg')(function* (orgId: OrgId) {
    const dirty = yield* Ref.modify(dirtyOrgIds, current =>
      HashSet.has(current, orgId) ? [true, HashSet.remove(current, orgId)] : [false, current]
    );
    if (dirty) yield* persistOrg(orgId);
    yield* Effect.annotateCurrentSpan({ orgId, dirty, persisted: dirty });
    return dirty;
  });

  const persistenceWorker = yield* Effect.forever(
    Effect.gen(function* () {
      yield* Queue.take(persistenceRequests);
      yield* Effect.sleep(Duration.millis(250));
      yield* Queue.clear(persistenceRequests);
      const pendingOrgIds = yield* Ref.getAndSet(dirtyOrgIds, HashSet.empty<OrgId>());
      yield* Effect.forEach(pendingOrgIds, persistOrg, { concurrency: 1, discard: true });
    })
  ).pipe(Effect.forkScoped);

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* Fiber.interrupt(persistenceWorker);
      const pendingOrgIds = yield* Ref.getAndSet(dirtyOrgIds, HashSet.empty<OrgId>());
      yield* Effect.forEach(pendingOrgIds, persistOrg, { concurrency: 1, discard: true });
      yield* Queue.shutdown(persistenceRequests);
    })
  );

  const ensureHydrated = Effect.fn('OrgCatalogState.ensureHydrated')(function* (orgId: OrgId) {
    if (HashSet.has(yield* Ref.get(hydratedOrgIds), orgId)) return;
    yield* Effect.gen(function* () {
      if (HashSet.has(yield* Ref.get(hydratedOrgIds), orgId)) return;
      const snapshot = yield* catalogStore
        .load(orgId)
        .pipe(
          Effect.catch(error =>
            Effect.logWarning('Failed to hydrate org metadata catalog', error).pipe(Effect.as(undefined))
          )
        );
      if (snapshot) {
        yield* Ref.update(persistedInventoryCache, current =>
          HashMap.union(
            current,
            HashMap.fromIterable(
              snapshot.inventory.map(inventory => [typeCacheKey(orgId, inventory.xmlName), inventory] as const)
            )
          )
        );
        if (snapshot.sobjects.list) {
          yield* Ref.update(sobjectListCache, current => HashMap.set(current, orgId, snapshot.sobjects.list ?? []));
        }
        yield* Ref.update(sobjectDescriptionCache, current =>
          HashMap.union(
            current,
            HashMap.fromIterable(
              snapshot.sobjects.descriptions.map(
                description => [sobjectDescriptionKey(orgId, description.name), description] as const
              )
            )
          )
        );
        yield* Ref.update(remoteTrackingCache, current =>
          HashMap.set(
            current,
            orgId,
            HashMap.fromIterable(
              snapshot.tracking.map(observation => [
                componentIdentity({ xmlName: observation.xmlName, fullName: observation.fullName }),
                {
                  reference: { xmlName: observation.xmlName, fullName: observation.fullName },
                  signature: observation.signature
                }
              ])
            )
          )
        );
        yield* Ref.update(metadataTypeCache, current => HashMap.set(current, orgId, snapshot.metadataTypes));
        yield* Ref.update(metadataListingCache, current =>
          HashMap.union(
            current,
            HashMap.fromIterable(
              snapshot.metadataListings.map(
                observation =>
                  [metadataListingKey(orgId, observation.xmlName, observation.folder), observation] as const
              )
            )
          )
        );
        yield* Ref.update(persistedGenerations, current => HashMap.set(current, orgId, snapshot.generation));
      }
      yield* Ref.update(hydratedOrgIds, current => HashSet.add(current, orgId));
    }).pipe(hydrateSemaphore.withPermits(1));
  });

  const getInventorySemaphore = Effect.fn('OrgCatalogState.getInventorySemaphore')(function* (key: string) {
    const existing = HashMap.get(yield* Ref.get(inventorySemaphores), key);
    if (Option.isSome(existing)) return existing.value;
    const candidate = yield* Semaphore.make(1);
    return yield* Ref.modify(inventorySemaphores, current => {
      const concurrent = HashMap.get(current, key);
      return Option.isSome(concurrent)
        ? [concurrent.value, current]
        : [candidate, HashMap.set(current, key, candidate)];
    });
  });

  const withInventorySemaphores =
    (semaphores: readonly Semaphore.Semaphore[]) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      semaphores.reduceRight((guarded, semaphore) => guarded.pipe(semaphore.withPermits(1)), effect);

  const getInventory = Effect.fn('OrgCatalogState.getInventory')((orgId: OrgId, xmlName: string) =>
    Ref.get(inventoryCache).pipe(
      Effect.map(HashMap.get(typeCacheKey(orgId, xmlName))),
      Effect.map(Option.getOrUndefined)
    )
  );
  const getPersistedInventory = Effect.fn('OrgCatalogState.getPersistedInventory')((orgId: OrgId, xmlName: string) =>
    Ref.get(persistedInventoryCache).pipe(
      Effect.map(HashMap.get(typeCacheKey(orgId, xmlName))),
      Effect.map(Option.getOrUndefined)
    )
  );
  const setInventory = Effect.fn('OrgCatalogState.setInventory')(
    (orgId: OrgId, xmlName: string, inventory: TypeInventory) =>
      Ref.update(inventoryCache, current => HashMap.set(current, typeCacheKey(orgId, xmlName), inventory))
  );
  const updateInventories = (update: (current: InventoryCache) => InventoryCache) => Ref.update(inventoryCache, update);
  const getHierarchyGeneration = Effect.fn('OrgCatalogState.getHierarchyGeneration')((orgId: OrgId, xmlName?: string) =>
    Ref.get(hierarchyGenerations).pipe(
      Effect.map(generations =>
        pipe(
          generations,
          HashMap.get(hierarchyGenerationKey(orgId, xmlName)),
          Option.getOrElse(() => 0)
        )
      )
    )
  );
  const invalidateHierarchyGenerations = (orgId: OrgId, xmlNames?: ReadonlySet<string>) =>
    Ref.update(hierarchyGenerations, current => {
      const keys = [
        hierarchyGenerationKey(orgId),
        ...(xmlNames ? [...xmlNames].map(xmlName => hierarchyGenerationKey(orgId, xmlName)) : [])
      ];
      return keys.reduce(
        (generations, key) =>
          HashMap.set(
            generations,
            key,
            pipe(
              generations,
              HashMap.get(key),
              Option.getOrElse(() => 0)
            ) + 1
          ),
        current
      );
    });

  const invalidateOrgInventories = Effect.fn('OrgCatalogState.invalidateOrgInventories')((orgId: OrgId) =>
    Ref.get(inventorySemaphores).pipe(
      Effect.map(HashMap.toEntries),
      Effect.map(entries =>
        entries
          .filter(([key]) => key.startsWith(`${orgId}\0`))
          .toSorted(([left], [right]) => left.localeCompare(right))
          .map(([, semaphore]) => semaphore)
      ),
      Effect.flatMap(activeTypeSemaphores =>
        Effect.all(
          [
            invalidateHierarchyGenerations(orgId),
            Ref.update(inventoryCache, current =>
              HashMap.filter(current, (_value, key) => !key.startsWith(`${orgId}\0`))
            ),
            Ref.update(persistedInventoryCache, current =>
              // Keep exact, incomplete discoveries so a source read remains available after a broad invalidation.
              HashMap.filter(current, (value, key) => !key.startsWith(`${orgId}\0`) || value.complete === false)
            ),
            Ref.update(workspaceTypeCache, current => HashMap.remove(current, orgId))
          ],
          { discard: true }
        ).pipe(withInventorySemaphores(activeTypeSemaphores))
      )
    )
  );

  /** Rebuild workspace presence while retaining metadata already discovered from the org. */
  const invalidateWorkspaceInventories = Effect.fn('OrgCatalogState.invalidateWorkspaceInventories')((orgId: OrgId) =>
    Ref.get(inventorySemaphores).pipe(
      Effect.map(HashMap.toEntries),
      Effect.map(entries =>
        entries
          .filter(([key]) => key.startsWith(`${orgId}\0`))
          .toSorted(([left], [right]) => left.localeCompare(right))
          .map(([, semaphore]) => semaphore)
      ),
      Effect.flatMap(activeTypeSemaphores =>
        Effect.gen(function* () {
          const loaded = yield* Ref.get(inventoryCache);
          yield* Ref.update(persistedInventoryCache, current =>
            HashMap.reduce(loaded, current, (preserved, value, key) => {
              if (!key.startsWith(`${orgId}\0`) || !value.complete) return preserved;
              const xmlName = key.slice(orgId.length + 1);
              return HashMap.set(preserved, key, toPersistedInventory(xmlName, value));
            })
          );
          yield* invalidateHierarchyGenerations(orgId);
          yield* Ref.update(inventoryCache, current =>
            HashMap.filter(current, (_value, key) => !key.startsWith(`${orgId}\0`))
          );
          yield* Ref.update(workspaceTypeCache, current => HashMap.remove(current, orgId));
        }).pipe(withInventorySemaphores(activeTypeSemaphores))
      )
    )
  );

  const invalidateTypes = Effect.fn('OrgCatalogState.invalidateTypes')(function* (
    orgId: OrgId,
    xmlNames: ReadonlySet<string>
  ) {
    const semaphores = yield* Effect.all(
      [...xmlNames].toSorted().map(xmlName => getInventorySemaphore(typeCacheKey(orgId, xmlName)))
    );
    yield* Effect.all(
      [
        invalidateHierarchyGenerations(orgId, xmlNames),
        Ref.update(inventoryCache, current =>
          HashMap.removeMany(
            current,
            [...xmlNames].map(xmlName => typeCacheKey(orgId, xmlName))
          )
        ),
        Ref.update(persistedInventoryCache, current =>
          HashMap.removeMany(
            current,
            [...xmlNames].map(xmlName => typeCacheKey(orgId, xmlName))
          )
        )
      ],
      { discard: true }
    ).pipe(withInventorySemaphores(semaphores));
  });

  const getWorkspaceTypes = Effect.fn('OrgCatalogState.getWorkspaceTypes')((orgId: OrgId) =>
    Ref.get(workspaceTypeCache).pipe(Effect.map(HashMap.get(orgId)), Effect.map(Option.getOrUndefined))
  );
  const setWorkspaceTypes = Effect.fn('OrgCatalogState.setWorkspaceTypes')(
    (orgId: OrgId, types: WorkspaceTypeInventory) =>
      Ref.update(workspaceTypeCache, current => HashMap.set(current, orgId, types))
  );
  const getSObjectList = Effect.fn('OrgCatalogState.getSObjectList')((orgId: OrgId) =>
    Ref.get(sobjectListCache).pipe(Effect.map(HashMap.get(orgId)), Effect.map(Option.getOrUndefined))
  );
  const setSObjectList = Effect.fn('OrgCatalogState.setSObjectList')(function* (
    orgId: OrgId,
    observations: readonly OrgSObjectSummary[]
  ) {
    return yield* Ref.modify(sobjectListCache, current => {
      const previous = pipe(current, HashMap.get(orgId), Option.getOrUndefined);
      const changed = !Equal.equals(withoutUndefinedFields(previous), withoutUndefinedFields(observations));
      return [changed, changed ? HashMap.set(current, orgId, observations) : current];
    });
  });
  const getSObjectDescription = Effect.fn('OrgCatalogState.getSObjectDescription')((orgId: OrgId, apiName: string) =>
    Ref.get(sobjectDescriptionCache).pipe(
      Effect.map(HashMap.get(sobjectDescriptionKey(orgId, apiName))),
      Effect.map(Option.getOrUndefined)
    )
  );
  const setSObjectDescription = Effect.fn('OrgCatalogState.setSObjectDescription')(function* (
    orgId: OrgId,
    description: OrgSObjectDescription
  ) {
    return yield* Ref.modify(sobjectDescriptionCache, current => {
      const key = sobjectDescriptionKey(orgId, description.name);
      const changed = !pipe(
        current,
        HashMap.get(key),
        Option.getOrUndefined,
        withoutUndefinedFields,
        Equal.equals(withoutUndefinedFields(description))
      );
      return [changed, changed ? HashMap.set(current, key, description) : current];
    });
  });
  const removeSObjectDescriptions = Effect.fn('OrgCatalogState.removeSObjectDescriptions')(function* (
    orgId: OrgId,
    apiNames?: ReadonlySet<string>
  ) {
    yield* Ref.update(sobjectDescriptionCache, current =>
      apiNames
        ? HashMap.removeMany(
            current,
            [...apiNames].map(apiName => sobjectDescriptionKey(orgId, apiName))
          )
        : HashMap.filter(current, (_value, key) => !key.startsWith(`${orgId}\0`))
    );
  });
  const invalidateSObjects = Effect.fn('OrgCatalogState.invalidateSObjects')(function* (
    orgId: OrgId,
    apiNames?: ReadonlySet<string>
  ) {
    yield* Ref.update(sobjectListCache, current => HashMap.remove(current, orgId));
    yield* removeSObjectDescriptions(orgId, apiNames);
  });
  const getTracking = Effect.fn('OrgCatalogState.getTracking')((orgId: OrgId) =>
    Ref.get(remoteTrackingCache).pipe(
      Effect.map(HashMap.get(orgId)),
      Effect.map(Option.getOrElse(() => HashMap.empty<string, RemoteTrackingObservation>()))
    )
  );
  const setTracking = Effect.fn('OrgCatalogState.setTracking')(
    (orgId: OrgId, observations: RemoteTrackingObservations) =>
      Ref.update(remoteTrackingCache, current => HashMap.set(current, orgId, observations))
  );
  const getMetadataTypes = Effect.fn('OrgCatalogState.getMetadataTypes')((orgId: OrgId) =>
    Ref.get(metadataTypeCache).pipe(Effect.map(HashMap.get(orgId)), Effect.map(Option.getOrUndefined))
  );
  const setMetadataTypes = Effect.fn('OrgCatalogState.setMetadataTypes')(function* (
    orgId: OrgId,
    observations: readonly MetadataTypeObservation[]
  ) {
    return yield* Ref.modify(metadataTypeCache, current => {
      const changed = !pipe(
        current,
        HashMap.get(orgId),
        Option.getOrUndefined,
        withoutUndefinedFields,
        Equal.equals(withoutUndefinedFields(observations))
      );
      return [changed, changed ? HashMap.set(current, orgId, observations) : current];
    });
  });
  const getMetadataListing = Effect.fn('OrgCatalogState.getMetadataListing')(
    (orgId: OrgId, xmlName: string, folder?: string) =>
      Ref.get(metadataListingCache).pipe(
        Effect.map(HashMap.get(metadataListingKey(orgId, xmlName, folder))),
        Effect.map(Option.getOrUndefined)
      )
  );
  const setMetadataListing = Effect.fn('OrgCatalogState.setMetadataListing')(function* (
    orgId: OrgId,
    observation: MetadataListingObservation
  ) {
    return yield* Ref.modify(metadataListingCache, current => {
      const key = metadataListingKey(orgId, observation.xmlName, observation.folder);
      const changed = !pipe(
        current,
        HashMap.get(key),
        Option.getOrUndefined,
        withoutUndefinedFields,
        Equal.equals(withoutUndefinedFields(observation))
      );
      return [changed, changed ? HashMap.set(current, key, observation) : current];
    });
  });
  const removeTracking = Effect.fn('OrgCatalogState.removeTracking')(function* (
    orgId: OrgId,
    identities: ReadonlySet<string>
  ) {
    yield* Ref.update(remoteTrackingCache, cache => {
      const observations = HashMap.get(cache, orgId);
      return Option.isSome(observations)
        ? HashMap.set(cache, orgId, HashMap.removeMany(observations.value, identities))
        : cache;
    });
  });

  return {
    ensureHydrated,
    flushOrg,
    getHierarchyGeneration,
    getInventory,
    getInventorySemaphore,
    getMetadataListing,
    getMetadataTypes,
    getPersistedInventory,
    getSObjectDescription,
    getSObjectList,
    getTracking,
    getWorkspaceTypes,
    invalidateOrgInventories,
    invalidateWorkspaceInventories,
    invalidateSObjects,
    invalidateTypes,
    persistOrg,
    queuePersist,
    removeTracking,
    setInventory,
    setMetadataListing,
    setMetadataTypes,
    setSObjectDescription,
    setSObjectList,
    setTracking,
    setWorkspaceTypes,
    updateInventories
  } as const;
});
export class OrgCatalogState extends Context.Service<OrgCatalogState, Effect.Success<typeof makeOrgCatalogState>>()(
  '@salesforce/vscode-services/internal/OrgCatalogState'
) {}
export const OrgCatalogStateLayer = Layer.effect(OrgCatalogState, makeOrgCatalogState);
