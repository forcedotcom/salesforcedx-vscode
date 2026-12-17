/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  type OrgId,
  type OrgMetadataCatalogApexComponentId,
  InactiveOrgOperationError,
  type OrgSObjectDescription,
  OrgMetadataCatalog,
  NoTargetOrgConfiguredError,
  ConnectionService,
  TargetOrgRef,
  FOLDERED_METADATA_TYPES,
  MetadataDescribeService,
  MetadataRegistryService,
  QueryService,
  orgIdFromConnection,
  TransmogrifierService,
  type OrgMetadataCatalogComponentReference,
  type OrgMetadataCatalogComponentEntry,
  type OrgMetadataCatalogEntry,
  type OrgMetadataCatalogFindQuery,
  type OrgMetadataCatalogFindResult,
  type OrgMetadataCatalogInternalEntry,
  type OrgMetadataCatalogReference,
  type OrgMetadataConsistency,
  type OrgMetadataHierarchyConsistency,
  documentUri as catalogDocumentUri,
  type OrgMetadataComponentReference,
  type OrgMetadataReference
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as DateTime from 'effect/DateTime';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { isTagged } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ConnectionHost } from '../core/connectionHost.js';
import { makePreventOrgChanges } from '../core/targetOrgGuard.js';
import { makeApexSourceById } from './apexSourceById.js';
import {
  ApexSourceTypeSchema,
  apexSourceSoqlWhere,
  apexSourceToolingIdentity,
  type ApexSourceType
} from './apexSourceTooling.js';
import { OrgCatalogInventory } from './orgCatalogInventory.js';
import { findInventoryComponent } from './orgCatalogKeys.js';
import { OrgCatalogState } from './orgCatalogState.js';
import { OrgCatalogTreeProjection } from './orgCatalogTreeProjection.js';
import { OrgCatalogWorkspace } from './orgCatalogWorkspace.js';
import { OrgMetadataCatalogRecorder } from './orgMetadataCatalogRecorder.js';

const toInternalReference = (reference: OrgMetadataCatalogReference): OrgMetadataReference => ({
  ...(reference.type ? { xmlName: reference.type } : {}),
  ...(reference.fullName ? { fullName: reference.fullName } : {})
});

const toInternalComponentReference = (
  reference: OrgMetadataCatalogComponentReference
): OrgMetadataComponentReference => ({ xmlName: reference.type, fullName: reference.fullName });

const toCatalogEntry = (entry: OrgMetadataCatalogInternalEntry): OrgMetadataCatalogEntry =>
  entry.kind === 'type'
    ? { ...entry, reference: { type: entry.reference.xmlName } }
    : { ...entry, reference: { type: entry.reference.xmlName, fullName: entry.reference.fullName } };

type ApexSourceReference = OrgMetadataCatalogComponentReference & { readonly type: ApexSourceType };

const isApexSourceReference = (reference: OrgMetadataCatalogComponentReference): reference is ApexSourceReference =>
  Schema.is(ApexSourceTypeSchema)(reference.type);

/**
 * Canonical, services-owned inventory and content catalog for metadata in the
 * active org and workspace. Consumers query it; only services mutates its
 * caches in response to org, workspace, and retrieve lifecycle events.
 */
const makeOrgMetadataCatalog = Effect.gen(function* () {
  const defaultOrgRef = yield* TargetOrgRef;
  const host = yield* ConnectionHost;
  const [
    connectionService,
    metadataDescribeService,
    transmogrifier,
    inventories,
    state,
    treeProjection,
    workspace,
    recorder,
    registry,
    queryService
  ] = yield* Effect.all([
    ConnectionService,
    MetadataDescribeService,
    TransmogrifierService,
    OrgCatalogInventory,
    OrgCatalogState,
    OrgCatalogTreeProjection,
    OrgCatalogWorkspace,
    OrgMetadataCatalogRecorder,
    MetadataRegistryService,
    QueryService
  ]);
  const preventOrgChanges = <A, E, R>(program: Effect.Effect<A, E, R>) =>
    makePreventOrgChanges(host.messages.orgChanged)(program).pipe(
      Effect.provideService(TargetOrgRef, defaultOrgRef),
      Effect.provideService(ConnectionService, connectionService)
    );
  const getActiveOrgId = Effect.fn('OrgMetadataCatalog.getActiveOrgId')(function* () {
    const { orgId } = yield* SubscriptionRef.get(defaultOrgRef);
    if (orgId) return orgId;

    // Startup race: ref may lack orgId; re-acquire connection for AuthFields org id.
    return yield* connectionService.getConnection().pipe(
      Effect.map(orgIdFromConnection),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new NoTargetOrgConfiguredError({ message: 'No default org is configured' })),
          onSome: Effect.succeed
        })
      )
    );
  });

  const resolveApexSourceById = yield* makeApexSourceById;
  const resolveApexComponentById = Effect.fn('OrgMetadataCatalog.resolveApexComponentById')(function* (
    component: OrgMetadataCatalogApexComponentId,
    expectedOrgId: OrgId
  ) {
    const orgId = yield* getActiveOrgId();
    if (orgId.slice(0, 15) !== expectedOrgId.slice(0, 15)) {
      return yield* new InactiveOrgOperationError({
        expectedOrgId,
        observedOrgId: orgId,
        message: host.messages.orgChanged(expectedOrgId)
      });
    }
    return yield* resolveApexSourceById(component, orgId);
  });

  const queryApexSource = Effect.fn('OrgMetadataCatalog.queryApexSource')(function* (
    orgId: OrgId,
    reference: ApexSourceReference
  ) {
    const identity = apexSourceToolingIdentity(reference.fullName);
    return yield* queryService
      .query(
        {
          soql: `SELECT Id FROM ${reference.type} WHERE ${apexSourceSoqlWhere(identity)} LIMIT 1`,
          tooling: true,
          orgId
        },
        Schema.Struct({ Id: Schema.String })
      )
      .pipe(
        Effect.map(result => result.totalSize > 0),
        Effect.tap(isFound =>
          isFound
            ? recorder.recordRemoteComponents(orgId, 'tooling-api', [
                {
                  type: reference.type,
                  fullName: reference.fullName,
                  ...(identity.namespacePrefix !== null ? { namespacePrefix: identity.namespacePrefix } : {})
                }
              ])
            : Effect.void
        )
      );
  });
  type ApexSourceLookupExit = Exit.Exit<boolean, Effect.Error<ReturnType<typeof queryApexSource>>>;
  const inFlightApexSourceLookups = yield* Ref.make<HashMap.HashMap<string, Deferred.Deferred<ApexSourceLookupExit>>>(
    HashMap.empty()
  );

  const findApexSource = Effect.fn('OrgMetadataCatalog.findApexSource')(function* (
    orgId: OrgId,
    reference: ApexSourceReference
  ) {
    const identity = apexSourceToolingIdentity(reference.fullName);
    yield* state.ensureHydrated(orgId);
    const [loaded, persisted] = yield* Effect.all([
      state.getInventory(orgId, reference.type),
      state.getPersistedInventory(orgId, reference.type)
    ]);
    const internalReference = toInternalComponentReference(reference);
    const recorded =
      findInventoryComponent(loaded?.components ?? HashMap.empty(), internalReference, identity.namespacePrefix)
        ?.inOrg === true ||
      persisted?.components.some(
        component =>
          component.fullName === reference.fullName &&
          ('namespacePrefix' in component ? (component.namespacePrefix ?? null) : null) === identity.namespacePrefix
      ) === true;
    if (recorded) {
      return true;
    }

    const key = `${orgId}\0${reference.type}\0${reference.fullName}`;
    const fresh = yield* Deferred.make<ApexSourceLookupExit>();
    const winner = yield* Ref.modify(inFlightApexSourceLookups, current => {
      const existing = HashMap.get(current, key);
      return Option.isSome(existing) ? [existing.value, current] : [fresh, HashMap.set(current, key, fresh)];
    });
    if (winner !== fresh) {
      const completedExit = yield* Deferred.await(winner);
      return yield* Exit.match(completedExit, { onFailure: Effect.failCause, onSuccess: Effect.succeed });
    }
    const resultExit = yield* queryApexSource(orgId, reference).pipe(Effect.exit);
    yield* Deferred.succeed(fresh, resultExit).pipe(
      Effect.andThen(Ref.update(inFlightApexSourceLookups, HashMap.remove(key)))
    );
    const found = yield* Exit.match(resultExit, { onFailure: Effect.failCause, onSuccess: Effect.succeed });
    yield* Effect.annotateCurrentSpan({ found, namespaceQualified: identity.namespacePrefix !== null });
    return found;
  });

  const resolveComponents = Effect.fn('OrgMetadataCatalog.resolveComponents')(function* (
    references: readonly OrgMetadataCatalogComponentReference[]
  ) {
    const orgId = yield* getActiveOrgId();
    const resolutions = yield* workspace.resolveComponents(orgId, references.map(toInternalComponentReference), {
      prefer: 'workspace'
    });
    yield* recorder.recordRemoteComponents(
      orgId,
      'tooling-api',
      resolutions.map(resolution => ({
        type: resolution.reference.xmlName,
        fullName: resolution.reference.fullName,
        documentUri: resolution.orgUri,
        ...(resolution.workspaceUri ? { workspaceUri: resolution.workspaceUri } : {})
      }))
    );
    return resolutions.map(resolution => ({
      ...resolution,
      reference: { type: resolution.reference.xmlName, fullName: resolution.reference.fullName }
    }));
  });

  const invalidateHierarchy = Effect.fn('OrgMetadataCatalog.invalidateHierarchy')(function* (
    orgId: OrgId,
    reference: OrgMetadataReference
  ) {
    if (!reference.xmlName) {
      yield* metadataDescribeService.invalidateDescribe(orgId);
    } else if (FOLDERED_METADATA_TYPES.has(reference.xmlName)) {
      yield* metadataDescribeService.invalidateAllListMetadata(orgId);
    } else {
      yield* metadataDescribeService.invalidateListMetadata(reference.xmlName, undefined, orgId);
    }
    yield* treeProjection.clearLoadedChildren(orgId, reference);
    yield* state.ensureHydrated(orgId);
    yield* reference.xmlName
      ? state.invalidateTypes(orgId, new Set([reference.xmlName]))
      : state.invalidateOrgInventories(orgId);
    yield* state.persistOrg(orgId);
  });

  const getChildren = Effect.fn('OrgMetadataCatalog.getChildren')(function* (
    reference: OrgMetadataCatalogReference = {},
    options: { readonly consistency?: OrgMetadataHierarchyConsistency } = {}
  ) {
    const orgId = yield* getActiveOrgId();
    const internalReference = toInternalReference(reference);
    if (options.consistency === 'cache-only') {
      return internalReference.xmlName
        ? yield* treeProjection.getChildrenCached(orgId, internalReference).pipe(
            Effect.map(children => children ?? []),
            Effect.map(Arr.map(toCatalogEntry))
          )
        : [];
    }
    if (options.consistency === 'refresh') yield* invalidateHierarchy(orgId, internalReference);
    return yield* treeProjection.getChildren(orgId, internalReference).pipe(Effect.map(Arr.map(toCatalogEntry)));
  });

  /** Whether the direct component inventory for a type is already available without an API call. */
  const hasTypeInventory = Effect.fn('OrgMetadataCatalog.hasTypeInventory')(function* (type: string) {
    const orgId = yield* getActiveOrgId();
    yield* state.ensureHydrated(orgId);
    const [loaded, persisted] = yield* Effect.all([
      state.getInventory(orgId, type),
      state.getPersistedInventory(orgId, type)
    ]);
    return Boolean(loaded?.complete ?? persisted?.complete);
  });

  const getEntries = Effect.fn('OrgMetadataCatalog.getEntries')(function* (
    references: readonly OrgMetadataCatalogComponentReference[],
    options: { readonly consistency?: OrgMetadataConsistency } = {}
  ) {
    const orgId = yield* getActiveOrgId();
    const internalReferences = references.map(toInternalComponentReference);
    if (options.consistency === 'refresh') {
      const xmlNames = new Set(internalReferences.map(reference => reference.xmlName));
      yield* Effect.forEach(
        xmlNames,
        xmlName =>
          FOLDERED_METADATA_TYPES.has(xmlName)
            ? metadataDescribeService.invalidateAllListMetadata(orgId)
            : metadataDescribeService.invalidateListMetadata(xmlName, undefined, orgId),
        { concurrency: 1, discard: true }
      );
      yield* state.ensureHydrated(orgId);
      yield* state.invalidateTypes(orgId, xmlNames);
      yield* state.persistOrg(orgId);
    }
    return yield* Effect.forEach(internalReferences, reference => inventories.getEntry(orgId, reference), {
      concurrency: 'unbounded'
    }).pipe(Effect.map(entries => entries.map(entry => (entry ? toCatalogEntry(entry) : entry))));
  });

  const find = Effect.fn('OrgMetadataCatalog.find')((query: OrgMetadataCatalogFindQuery) =>
    preventOrgChanges(
      Effect.gen(function* () {
        const orgId = yield* getActiveOrgId();
        yield* Effect.annotateCurrentSpan({
          evidenceCount: query.evidence.length,
          metadataTypeCount: new Set(query.evidence.map(reference => reference.type)).size,
          componentRequested: query.resultKinds.includes('component'),
          sobjectRequested: query.resultKinds.includes('sobject')
        });
        const results = yield* Effect.forEach(
          query.evidence,
          reference =>
            Effect.gen(function* () {
              const observedAt = DateTime.formatIso(yield* DateTime.now);
              if (isApexSourceReference(reference) && query.resultKinds.includes('component')) {
                const [workspaceResolution] = yield* workspace.findWorkspaceComponents([
                  toInternalComponentReference(reference)
                ]);
                const inOrg = yield* findApexSource(orgId, reference);
                if (!workspaceResolution?.workspaceUri && !inOrg) {
                  return [{ _tag: 'not-found' as const, reference, resultKind: 'component' as const }];
                }
                const resolvedDocumentUri =
                  workspaceResolution?.workspaceUri ??
                  (yield* catalogDocumentUri({ orgId, ...toInternalComponentReference(reference) }).pipe(
                    Effect.provideService(MetadataRegistryService, registry)
                  ));
                return [
                  {
                    _tag: 'component' as const,
                    reference,
                    entry: {
                      kind: 'component',
                      reference,
                      orgId,
                      observedAt,
                      provenance:
                        inOrg && workspaceResolution?.workspaceUri
                          ? 'metadata-api+workspace'
                          : inOrg
                            ? 'tooling-api'
                            : 'workspace',
                      name: reference.fullName,
                      documentUri: resolvedDocumentUri,
                      inOrg,
                      inWorkspace: Boolean(workspaceResolution?.workspaceUri),
                      ...(workspaceResolution?.workspaceUri ? { workspaceUri: workspaceResolution.workspaceUri } : {})
                    } satisfies OrgMetadataCatalogComponentEntry
                  }
                ];
              }
              const component = query.resultKinds.includes('component')
                ? yield* workspace.findWorkspaceComponents([toInternalComponentReference(reference)]).pipe(
                    Effect.flatMap(([workspaceResolution]) => {
                      if (workspaceResolution?.workspaceUri) {
                        return Effect.succeed<readonly OrgMetadataCatalogFindResult[]>([
                          {
                            _tag: 'component' as const,
                            reference,
                            entry: {
                              kind: 'component',
                              reference,
                              orgId,
                              observedAt,
                              provenance: 'workspace',
                              name: reference.fullName,
                              documentUri: workspaceResolution.workspaceUri,
                              inOrg: false,
                              inWorkspace: true,
                              workspaceUri: workspaceResolution.workspaceUri
                            } satisfies OrgMetadataCatalogComponentEntry
                          }
                        ]);
                      }
                      return inventories.getEntry(orgId, toInternalComponentReference(reference)).pipe(
                        Effect.map((entry): readonly OrgMetadataCatalogFindResult[] =>
                          entry?.kind === 'component'
                            ? [
                                {
                                  _tag: 'component' as const,
                                  reference,
                                  entry: {
                                    ...entry,
                                    kind: 'component' as const,
                                    reference: { type: entry.reference.xmlName, fullName: entry.reference.fullName }
                                  }
                                }
                              ]
                            : [{ _tag: 'not-found' as const, reference, resultKind: 'component' as const }]
                        )
                      );
                    })
                  )
                : [];
              if (reference.type !== 'CustomObject' || !query.resultKinds.includes('sobject')) return component;

              yield* state.ensureHydrated(orgId);
              const cached = yield* state.getSObjectDescription(orgId, reference.fullName);
              if (cached) {
                return [...component, { _tag: 'sobject' as const, reference, description: cached }];
              }
              const rawSObject = yield* metadataDescribeService
                .describeCustomObject(reference.fullName, orgId)
                .pipe(
                  Effect.catchTag('MetadataDescribeError', error => (error.notFound ? Effect.void : Effect.fail(error)))
                );
              if (rawSObject === undefined) {
                return [...component, { _tag: 'not-found' as const, reference, resultKind: 'sobject' as const }];
              }
              const transformed = yield* transmogrifier.toMinimalSObject(rawSObject);
              const sobjectDescription: OrgSObjectDescription = {
                ...transformed,
                orgId,
                observedAt,
                provenance: 'rest-api' as const
              };
              const description = yield* state
                .getSObjectDescription(orgId, sobjectDescription.name)
                .pipe(
                  Effect.flatMap(recorded =>
                    recorded
                      ? Effect.succeed(recorded)
                      : state
                          .setSObjectDescription(orgId, sobjectDescription)
                          .pipe(Effect.andThen(state.queuePersist(orgId)), Effect.as(sobjectDescription))
                  )
                );
              return [
                ...component,
                {
                  _tag: 'sobject' as const,
                  reference,
                  description
                }
              ];
            }),
          { concurrency: 'unbounded' }
        );
        const flattened = results.flat();
        yield* Effect.annotateCurrentSpan({
          componentResultCount: flattened.filter(isTagged('component')).length,
          notFoundResultCount: flattened.filter(isTagged('not-found')).length,
          sobjectResultCount: flattened.filter(isTagged('sobject')).length
        });
        return flattened;
      })
    )
  );

  return {
    find,
    getChildren,
    getEntries,
    hasTypeInventory,
    resolveApexComponentById,
    resolveComponents
  } as const;
});
export const OrgMetadataCatalogLayer = Layer.effect(OrgMetadataCatalog, makeOrgMetadataCatalog);
