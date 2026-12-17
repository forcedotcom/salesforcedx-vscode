/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import { standardValueSet } from '@salesforce/source-deploy-retrieve';
import {
  ChannelService,
  ConnectionService,
  TargetOrgRef,
  FOLDERED_METADATA_TYPES,
  FilePropertiesByFullName,
  FilePropertiesSchema,
  MetadataDescribeError,
  ListMetadataError,
  MetadataDescribeService,
  NoTargetOrgConfiguredError,
  orgIdFromConnection,
  type OrgId,
  type SObjectGlobalDescribeItem
} from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Cache from 'effect/Cache';
import * as Context from 'effect/Context';
import * as Data from 'effect/Data';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Predicate from 'effect/Predicate';
import * as S from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { referencesToAffectedSObjects } from '../orgCatalog/orgCatalogKeys.js';
import { OrgMetadataCatalogRecorder } from '../orgCatalog/orgMetadataCatalogRecorder.js';
import { unknownToErrorCause } from './shared.js';

const NON_SUPPORTED_TYPES = new Set(['ContentWorkspace', 'InstalledPackage', 'Profile', 'Scontrol']);
type DescribeSObjectResult = Awaited<ReturnType<Connection['describe']>>;
type SObjectBatchError = { errorCode: string; message: string };
type SObjectBatchSubRequest = { method: string; url: string };
type SObjectBatchRequest = { batchRequests: SObjectBatchSubRequest[] };
type SObjectBatchSubResponse = { statusCode: number; result: DescribeSObjectResult | SObjectBatchError[] };
type SObjectBatchResponse = { hasErrors: boolean; results: SObjectBatchSubResponse[] };
class ListMetadataKey extends Data.Class<{ readonly type: string; readonly folder?: string }> {}
const SOBJECT_CLIENT_ID = 'sfdx-vscode';
const MAX_SOBJECT_BATCH_SIZE = 25;
const BATCH_API_CONCURRENCY = 15;

/** Invalidate only caches affected by tracking or hierarchy changes. */
export class MetadataDescribeInvalidation extends Context.Service<
  MetadataDescribeInvalidation,
  {
    readonly invalidateForTracking: (
      orgId: OrgId,
      references: readonly { readonly xmlName: string; readonly fullName: string }[],
      sObjectOnly?: boolean
    ) => Effect.Effect<void>;
    readonly invalidateHierarchy: (orgId: OrgId, xmlName?: string) => Effect.Effect<void>;
  }
>()('@salesforce/vscode-services/internal/MetadataDescribeInvalidation') {}

export const MetadataDescribeServiceLayer = Layer.effectContext(
  Effect.gen(function* () {
    const connectionService = yield* ConnectionService;
    const defaultOrgRef = yield* TargetOrgRef;
    const channel = yield* ChannelService;
    const recorder = yield* OrgMetadataCatalogRecorder;
    const getConnection = (orgId: OrgId) => connectionService.getConnectionForOrg(orgId);

    const resolveOrgId = Effect.fn('MetadataDescribeService.resolveOrgId')(function* (expectedOrgId?: OrgId) {
      if (expectedOrgId) {
        yield* connectionService.getConnectionForOrg(expectedOrgId);
        return expectedOrgId;
      }
      const { orgId } = yield* SubscriptionRef.get(defaultOrgRef);
      if (orgId) return orgId;
      const connection = yield* connectionService.getConnection();
      return yield* Option.match(orgIdFromConnection(connection), {
        onNone: () =>
          Effect.fail(
            new NoTargetOrgConfiguredError({
              message: 'Failed to resolve metadata operation org: No orgId found in connection'
            })
          ),
        onSome: Effect.succeed
      });
    });

    /** Resolves the org id for invalidation: the explicit org if given, else the active org, or undefined. */
    const resolveOptionalOrgId = Effect.fn('MetadataDescribeService.resolveOptionalOrgId')(function* (
      expectedOrgId?: OrgId
    ) {
      const { orgId: activeOrgId } = yield* SubscriptionRef.get(defaultOrgRef);
      return expectedOrgId ?? activeOrgId;
    });

    // ---------------------------------------------------------------------------
    // Performers — execute network calls, used as Cache lookup functions.
    // orgId is passed explicitly for span annotation and connection resolution.
    // ---------------------------------------------------------------------------

    const performDescribe = Effect.fn('MetadataDescribeService.performDescribe')(function* (orgId: OrgId) {
      yield* Effect.annotateCurrentSpan({ orgId });
      const conn = yield* getConnection(orgId);
      return yield* Effect.tryPromise({
        try: () => conn.metadata.describe(),
        catch: e => {
          const { cause } = unknownToErrorCause(e);
          return new MetadataDescribeError({
            cause,
            function: 'describe',
            message: `Failed to describe metadata: ${getErrorMessage(cause)}`
          });
        }
      }).pipe(
        Effect.withSpan('describe (API call)'),
        Effect.map(describeResult =>
          describeResult.metadataObjects.filter(obj => !NON_SUPPORTED_TYPES.has(obj.xmlName))
        ),
        Effect.tap(filteredResult =>
          Effect.suspend(() =>
            channel.appendToChannel(`Metadata describe call completed. Found ${filteredResult.length} metadata types.`)
          )
        )
      );
    });

    const performListSObjects = Effect.fn('MetadataDescribeService.performListSObjects')(function* (orgId: OrgId) {
      yield* Effect.annotateCurrentSpan({ orgId });
      const conn = yield* getConnection(orgId);
      return yield* Effect.tryPromise({
        try: () => conn.describeGlobal(),
        catch: e => {
          const { cause } = unknownToErrorCause(e);
          return new MetadataDescribeError({
            cause,
            function: 'listSObjects',
            message: `Failed to list sobjects: ${getErrorMessage(cause)}`
          });
        }
      }).pipe(
        Effect.map(result =>
          result.sobjects.map(
            s =>
              ({
                name: s.name,
                custom: s.custom,
                queryable: s.queryable,
                triggerable: s.triggerable
              }) satisfies SObjectGlobalDescribeItem
          )
        ),
        Effect.withSpan('listSObjects (API call)')
      );
    });

    /**
     * Fetches a single SObject describe from the API.
     * Key is a plain objectName — org isolation is provided by the per-org cache.
     */
    const performDescribeCustomObject = Effect.fn('MetadataDescribeService.performDescribeCustomObject')(function* (
      orgId: OrgId,
      objectName: string
    ) {
      yield* Effect.annotateCurrentSpan({ orgId, objectName });
      const conn = yield* getConnection(orgId);
      return yield* Effect.tryPromise({
        try: () => conn.describe(objectName),
        catch: e => {
          const { cause } = unknownToErrorCause(e);
          return new MetadataDescribeError({
            cause,
            function: 'describeCustomObject',
            objectName,
            notFound: isSObjectNotFound(cause),
            message: `Failed to describe sobject ${objectName}: ${getErrorMessage(cause)}`
          });
        }
      }).pipe(Effect.withSpan('describeCustomObject (API call)', { attributes: { objectName } }));
    });

    /**
     * Fetches metadata component list for a given type/folder from the API.
     * orgId is passed for span annotation; type and folder drive the API call.
     */
    const performListMetadata = Effect.fn('MetadataDescribeService.performListMetadata')(function* (
      orgId: OrgId,
      type: string,
      folder: string | undefined
    ) {
      yield* Effect.annotateCurrentSpan({ orgId, type, folder });

      // StandardValueSet does not support wildcard retrieval via metadata.list — use the
      // static registry from SDR which lists all known StandardValueSet names.
      if (type === 'StandardValueSet' && !folder) {
        return standardValueSet.fullnames
          .map(fullName => ({ fullName, type: 'StandardValueSet' as const }))
          .toSorted((a, b) => a.fullName.localeCompare(b.fullName));
      }

      const conn = yield* getConnection(orgId);
      return yield* Effect.tryPromise({
        try: () => conn.metadata.list({ type, ...(folder ? { folder } : {}) }),
        catch: e => {
          const { cause } = unknownToErrorCause(e);
          return new ListMetadataError({
            cause,
            metadataType: type,
            folder,
            message: `Failed to list metadata type ${type}${folder ? ` in folder ${folder}` : ''}: ${getErrorMessage(cause)}`
          });
        }
      }).pipe(
        Effect.map(Arr.ensure),
        Effect.tap(items => Effect.annotateCurrentSpan({ resultCount: items.length })),
        Effect.withSpan('listMetadata (API call)'),
        Effect.flatMap(arr => S.decodeUnknownEffect(S.Array(FilePropertiesSchema))(arr)),
        Effect.map(arr => arr.toSorted((a, b) => a.fullName.localeCompare(b.fullName))),
        Effect.map(Arr.dedupeAdjacentWith(FilePropertiesByFullName)),
        Effect.mapError(e => {
          const { cause } = unknownToErrorCause(e);
          return new ListMetadataError({
            cause,
            metadataType: type,
            folder,
            message: `Failed to decode list metadata result for type ${type}${folder ? ` in folder ${folder}` : ''}: ${getErrorMessage(cause)}`
          });
        })
      );
    });

    const runSObjectBatch = Effect.fn('MetadataDescribeService.runSObjectBatch')(function* (
      orgId: OrgId,
      names: readonly string[]
    ) {
      const conn = yield* getConnection(orgId);
      const body: SObjectBatchRequest = {
        batchRequests: names.map(name => ({ method: 'GET', url: `v${conn.version}/sobjects/${name}/describe` }))
      };
      return yield* Effect.tryPromise({
        try: () =>
          conn.request<SObjectBatchResponse>({
            method: 'POST',
            url: '/composite/batch',
            body: JSON.stringify(body),
            headers: {
              'User-Agent': 'salesforcedx-extension',
              'Sforce-Call-Options': `client=${SOBJECT_CLIENT_ID}`
            }
          }),
        catch: e => {
          const { cause } = unknownToErrorCause(e);
          return new MetadataDescribeError({
            cause,
            function: 'describeCustomObjects',
            message: `Failed to batch describe sobjects: ${getErrorMessage(cause)}`
          });
        }
      }).pipe(Effect.map(res => res?.results));
    });

    // ---------------------------------------------------------------------------
    // Per-org cache registry.
    //
    // Each org gets its own OrgCacheState (three caches) created lazily on first
    // access. orgId is captured in each loader closure at creation time — loaders
    // never read defaultOrgRef dynamically, eliminating race conditions.
    //
    // The registry itself uses Duration.infinity so org caches persist for the
    // lifetime of the extension session (capacity 20 covers normal multi-org use).
    // ---------------------------------------------------------------------------

    const orgCacheRegistry = yield* Cache.makeWith(
      (orgId: OrgId) =>
        Effect.gen(function* () {
          const describeCache = yield* Cache.makeWith((_key: string) => performDescribe(orgId), {
            capacity: 1,
            timeToLive: Exit.match({
              onSuccess: () => Duration.minutes(30),
              onFailure: () => Duration.zero
            })
          });

          const listSObjectsCache = yield* Cache.makeWith((_key: string) => performListSObjects(orgId), {
            capacity: 1,
            timeToLive: Exit.match({
              onSuccess: () => Duration.minutes(15),
              onFailure: () => Duration.zero
            })
          });

          const sobjectDescribeCache = yield* Cache.makeWith(
            (objectName: string) => performDescribeCustomObject(orgId, objectName),
            {
              capacity: 2000,
              timeToLive: Exit.match({
                onSuccess: () => Duration.minutes(15),
                onFailure: () => Duration.zero
              })
            }
          );

          const listMetadataCache = yield* Cache.makeWith(
            (key: ListMetadataKey) => performListMetadata(orgId, key.type, key.folder),
            {
              capacity: 500,
              timeToLive: Exit.match({
                onSuccess: () => Duration.minutes(5),
                onFailure: () => Duration.zero
              })
            }
          );

          return { describeCache, listSObjectsCache, sobjectDescribeCache, listMetadataCache };
        }),
      {
        capacity: 20,
        timeToLive: Exit.match({
          onSuccess: () => Duration.infinity,
          onFailure: () => Duration.zero
        })
      }
    );

    // ---------------------------------------------------------------------------
    // Public service methods
    // ---------------------------------------------------------------------------

    const invalidateDescribe = Effect.fn('MetadataDescribeService.invalidateDescribe')(function* (
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { describeCache } = yield* Cache.get(orgCacheRegistry, orgId);
      yield* Cache.invalidate(describeCache, 'describe');
    });

    const invalidateListMetadata = Effect.fn('MetadataDescribeService.invalidateListMetadata')(function* (
      type: string,
      folder?: string,
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { listMetadataCache } = yield* Cache.get(orgCacheRegistry, orgId);
      const key = new ListMetadataKey({ type, folder });
      yield* Cache.invalidate(listMetadataCache, key);
    });

    const invalidateAllListMetadata = Effect.fn('MetadataDescribeService.invalidateAllListMetadata')(function* (
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { listMetadataCache } = yield* Cache.get(orgCacheRegistry, orgId);
      yield* Cache.invalidateAll(listMetadataCache);
    });

    const invalidateSObjectDescribe = Effect.fn('MetadataDescribeService.invalidateSObjectDescribe')(function* (
      objectName: string,
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { sobjectDescribeCache } = yield* Cache.get(orgCacheRegistry, orgId);
      yield* Cache.invalidate(sobjectDescribeCache, objectName);
    });

    const invalidateSObjectDescribes = Effect.fn('MetadataDescribeService.invalidateSObjectDescribes')(function* (
      objectNames?: readonly string[],
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { sobjectDescribeCache } = yield* Cache.get(orgCacheRegistry, orgId);
      yield* objectNames
        ? Effect.forEach(objectNames, objectName => Cache.invalidate(sobjectDescribeCache, objectName), {
            discard: true
          })
        : Cache.invalidateAll(sobjectDescribeCache);
    });

    const invalidateListSObjects = Effect.fn('MetadataDescribeService.invalidateListSObjects')(function* (
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOptionalOrgId(expectedOrgId);
      if (!orgId) return;
      const { listSObjectsCache } = yield* Cache.get(orgCacheRegistry, orgId);
      yield* Cache.invalidate(listSObjectsCache, 'global');
    });

    /** Invalidates listMetadata and SObject describe caches for the metadata types/objects affected by a set of changes. */
    const invalidateForMetadataChanges = Effect.fn('MetadataDescribeService.invalidateForMetadataChanges')(function* (
      orgId: OrgId,
      references: readonly { readonly xmlName: string; readonly fullName: string }[]
    ) {
      const affectedTypes = new Set(references.map(reference => reference.xmlName));
      yield* Effect.forEach(
        affectedTypes,
        xmlName =>
          FOLDERED_METADATA_TYPES.has(xmlName)
            ? invalidateAllListMetadata(orgId)
            : invalidateListMetadata(xmlName, undefined, orgId),
        { discard: true }
      );
      const affectedSObjects = referencesToAffectedSObjects(references);
      if (affectedSObjects.size > 0) {
        yield* invalidateListSObjects(orgId);
        yield* invalidateSObjectDescribes([...affectedSObjects], orgId);
      }
    });

    const describe = Effect.fn('MetadataDescribeService.describe')(function* (expectedOrgId?: OrgId) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      const { describeCache } = yield* Cache.get(orgCacheRegistry, orgId);
      return yield* Cache.get(describeCache, 'describe').pipe(
        Effect.tap(result => recorder.recordMetadataTypes(orgId, result))
      );
    });

    const listSObjects = Effect.fn('MetadataDescribeService.listSObjects')(function* (expectedOrgId?: OrgId) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      const { listSObjectsCache } = yield* Cache.get(orgCacheRegistry, orgId);
      return yield* Cache.get(listSObjectsCache, 'global').pipe(
        Effect.tap(result => recorder.recordSObjectList(orgId, result))
      );
    });

    const describeCustomObject = Effect.fn('MetadataDescribeService.describeCustomObject')(function* (
      objectName: string,
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      const { sobjectDescribeCache } = yield* Cache.get(orgCacheRegistry, orgId);
      return yield* Cache.get(sobjectDescribeCache, objectName).pipe(
        Effect.tap(result => recorder.recordSObjectDescription(orgId, result))
      );
    });

    /**
     * Describes multiple SObjects via the composite/batch API (25 per batch,
     * up to 15 batches in flight). Results are written into the per-org
     * sobjectDescribeCache as a side-effect so subsequent single-object lookups
     * via describeCustomObject() benefit from the warm cache.
     *
     * No upfront cache probe — batches start immediately.
     */
    const describeCustomObjects = Effect.fn('MetadataDescribeService.describeCustomObjects')(function* (
      objectNames: string[],
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      const { sobjectDescribeCache } = yield* Cache.get(orgCacheRegistry, orgId);

      yield* Effect.annotateCurrentSpan({ objectCount: objectNames.length, orgId });

      // Check which names are already in the cache (concurrent synchronous map lookups).
      // On a warm cache (second run in same session) all 1367 names hit → zero batch API calls.
      const cacheChecks = yield* Effect.all(
        objectNames.map(name => Cache.getSuccess(sobjectDescribeCache, name).pipe(Effect.map(opt => ({ name, opt })))),
        { concurrency: 'unbounded' }
      );

      const { hits, missNames } = cacheChecks.reduce<{ hits: DescribeSObjectResult[]; missNames: string[] }>(
        (acc, { name, opt }) => {
          if (Option.isSome(opt)) acc.hits.push(opt.value);
          else acc.missNames.push(name);
          return acc;
        },
        { hits: [], missNames: [] }
      );

      yield* Effect.annotateCurrentSpan({ cacheHits: hits.length, cacheMisses: missNames.length });

      if (missNames.length === 0) {
        return Stream.fromIterable(hits).pipe(Stream.tap(result => recorder.recordSObjectDescription(orgId, result)));
      }

      const missStream = Stream.fromIterable(missNames).pipe(
        Stream.grouped(MAX_SOBJECT_BATCH_SIZE),
        Stream.mapEffect(
          batch => {
            const names = batch;
            return runSObjectBatch(orgId, names).pipe(
              Effect.map(results =>
                results.flatMap((sr, i) => (Array.isArray(sr.result) ? [] : [{ name: names[i], result: sr.result }]))
              ),
              Effect.tap(pairs =>
                Effect.all(
                  pairs.map(({ name, result }) => Cache.set(sobjectDescribeCache, name, result)),
                  { concurrency: 'unbounded' }
                )
              ),
              Effect.map(pairs => pairs.map(p => p.result))
            );
          },
          { concurrency: BATCH_API_CONCURRENCY }
        ),
        Stream.flattenIterable
      );

      return Stream.concat(Stream.fromIterable(hits), missStream).pipe(
        Stream.tap(result => recorder.recordSObjectDescription(orgId, result))
      );
    });

    const listMetadata = Effect.fn('MetadataDescribeService.listMetadata')(function* (
      type: string,
      folder?: string,
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      const { listMetadataCache } = yield* Cache.get(orgCacheRegistry, orgId);
      const key = new ListMetadataKey({ type, folder });
      return yield* Cache.get(listMetadataCache, key).pipe(
        Effect.tap(result => recorder.recordMetadataListing(orgId, type, folder, result))
      );
    });

    /** Lists folders containing a metadata type, combining Classic and Lightning email folders. */
    const listMetadataFolders = Effect.fn('MetadataDescribeService.listMetadataFolders')(function* (
      type: string,
      expectedOrgId?: OrgId
    ) {
      const orgId = yield* resolveOrgId(expectedOrgId);
      return yield* Effect.forEach(
        type === 'EmailTemplate' ? ['EmailFolder', 'EmailTemplateFolder'] : [`${type}Folder`],
        folderType => listMetadata(folderType, undefined, orgId),
        { concurrency: 'unbounded' }
      ).pipe(Effect.map(Arr.flatten), Effect.map(Arr.dedupeWith(FilePropertiesByFullName)));
    });

    const listMetadataCached = Effect.fn('MetadataDescribeService.listMetadataCached')(function* (
      type: string,
      folder?: string,
      expectedOrgId?: OrgId
    ) {
      const { orgId: activeOrgId } = yield* SubscriptionRef.get(defaultOrgRef);
      const orgId =
        activeOrgId && (!expectedOrgId || activeOrgId === expectedOrgId)
          ? activeOrgId
          : yield* resolveOrgId(expectedOrgId);
      const { listMetadataCache } = yield* Cache.get(orgCacheRegistry, orgId);
      const key = new ListMetadataKey({ type, folder });
      return yield* Cache.getSuccess(listMetadataCache, key);
    });

    return Context.make(MetadataDescribeService, {
      invalidateDescribe,
      invalidateAllListMetadata,
      invalidateListMetadata,
      invalidateSObjectDescribe,
      invalidateSObjectDescribes,
      invalidateListSObjects,
      invalidateForMetadataChanges,
      describe,
      listMetadata,
      listMetadataFolders,
      listMetadataCached,
      listSObjects,
      describeCustomObject,
      describeCustomObjects
    }).pipe(
      Context.add(MetadataDescribeInvalidation, {
        invalidateForTracking: (orgId, references, sObjectOnly = false) =>
          sObjectOnly
            ? invalidateSObjectDescribes([...referencesToAffectedSObjects(references)], orgId)
            : invalidateForMetadataChanges(orgId, references),
        invalidateHierarchy: Effect.fn('MetadataDescribeService.invalidateHierarchy')(function* (
          orgId: OrgId,
          xmlName?: string
        ) {
          if (!xmlName) return yield* invalidateDescribe(orgId);
          return yield* FOLDERED_METADATA_TYPES.has(xmlName)
            ? invalidateAllListMetadata(orgId)
            : invalidateListMetadata(xmlName, undefined, orgId);
        })
      })
    );
  })
);
const isSObjectNotFound = (cause: unknown): boolean =>
  Predicate.isError(cause) && /does not exist|not found|invalid type|resource.*not.*found/i.test(cause.message);
