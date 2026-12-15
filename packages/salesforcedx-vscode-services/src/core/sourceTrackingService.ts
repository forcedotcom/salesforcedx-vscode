/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { Org } from '@salesforce/core';
import {
  ComponentSet,
  ComponentStatus,
  type DeployResult,
  type FileResponse,
  type RetrieveResult
} from '@salesforce/source-deploy-retrieve';
import type { SourceTracking, ChangeResult } from '@salesforce/source-tracking';
import {
  ChannelService,
  ConfigService,
  ConnectionService,
  MetadataRegistryService,
  ProjectService,
  SourceTrackingConflictError,
  SourceTrackingError,
  SourceTrackingNotEnabledError,
  SourceTrackingService,
  TargetOrgRef,
  orgIdFromConnection,
  type OrgId,
  type SourceTrackingOperationError,
  type SourceTrackingStatusOptions
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as HashSet from 'effect/HashSet';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as SubscriptionRef from 'effect/SubscriptionRef';
// Match the SDK's project-path cache key.
import { normalize } from 'node:path';
import { OrgMetadataCatalogRecorder } from '../orgCatalog/orgMetadataCatalogRecorder.js';
import { MetadataDescribeInvalidation } from './metadataDescribeService.js';
import { MetadataOperationOrgLayer, type MetadataOperationOrgSnapshot } from './metadataOperationOrg.js';
import { unknownToErrorCause } from './shared.js';
import { releaseSourceTrackingShadowRepo } from './sourceTrackingShadowRepoLifecycle.js';

const toTrackingError = (error: unknown) => new SourceTrackingError(unknownToErrorCause(error));
const ResolvedChangeResultSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  origin: Schema.Literals(['local', 'remote']),
  deleted: Schema.optional(Schema.Boolean),
  modified: Schema.optional(Schema.Boolean),
  changedBy: Schema.optional(Schema.String),
  revisionCounter: Schema.optional(Schema.Number),
  lastModifiedDate: Schema.optional(Schema.String),
  memberIdOrName: Schema.optional(Schema.String),
  filenames: Schema.String.pipe(Schema.Array, Schema.mutable, Schema.optional),
  ignored: Schema.optional(Schema.Boolean)
});
const resolvedChanges = (changes: readonly ChangeResult[]) =>
  changes.filter((change): change is ChangeResult & Schema.Schema.Type<typeof ResolvedChangeResultSchema> =>
    Schema.is(ResolvedChangeResultSchema)(change)
  );

/** Compatibility with metadata operation callers that already captured their org. */
export class SourceTrackingResultUpdates extends Context.Service<
  SourceTrackingResultUpdates,
  {
    readonly maybeUpdateTrackingFromRetrieve: (
      result: RetrieveResult,
      org: MetadataOperationOrgSnapshot
    ) => Effect.Effect<void, SourceTrackingOperationError>;
    readonly maybeUpdateTrackingFromDeploy: (
      result: DeployResult,
      org: MetadataOperationOrgSnapshot
    ) => Effect.Effect<void, SourceTrackingOperationError>;
  }
>()('@salesforce/vscode-services/internal/SourceTrackingResultUpdates') {}

export const SourceTrackingServiceLayer = Layer.effectContext(
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const projects = yield* ProjectService;
    const config = yield* ConfigService;
    const registry = yield* MetadataRegistryService;
    const descriptions = yield* MetadataDescribeInvalidation;
    const recorder = yield* OrgMetadataCatalogRecorder;
    const channel = yield* ChannelService;
    const orgRef = yield* TargetOrgRef;
    const creation = yield* Semaphore.make(1);
    const local = yield* Semaphore.make(1);
    const remote = yield* Semaphore.make(1);
    const current = yield* Ref.make(Option.none<{ orgId: OrgId; tracking: SourceTracking }>());
    const native = <A>(name: string, run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: toTrackingError }).pipe(Effect.withSpan(name));

    /** Cache by org ID, as before the Effect migration. SDK caches retain their native lifecycle. */
    const getOrCreateTracking = Effect.fn('SourceTrackingService.getOrCreateTracking')(
      function* (expectedOrgId?: OrgId) {
        const orgId = expectedOrgId ?? (yield* SubscriptionRef.get(orgRef)).orgId;
        const cached = yield* Ref.get(current);
        if (Option.isSome(cached) && cached.value.orgId === orgId) return cached.value.tracking;

        // ShadowRepo is keyed only by project, despite its org-specific storage.
        // Release even a foreign cached instance before creating tracking for this org.
        const project = yield* projects.getSfProject();
        yield* Effect.sync(() => releaseSourceTrackingShadowRepo(normalize(project.getPath())));
        const [connection, access, aggregator] = yield* Effect.all(
          [
            expectedOrgId ? connections.getConnectionForOrg(expectedOrgId) : connections.getConnection(),
            registry.getRegistryAccess(),
            config.getConfigAggregator()
          ],
          { concurrency: 'unbounded' }
        );
        if ((yield* SubscriptionRef.get(orgRef)).tracksSource !== true)
          return yield* new SourceTrackingNotEnabledError({ message: 'Source tracking is not enabled' });
        const [org, { SourceTracking }] = yield* Effect.all(
          [
            native('Org.create', () => Org.create({ connection, aggregator })),
            Effect.promise(() => import('@salesforce/source-tracking')).pipe(
              Effect.withSpan('import @salesforce/source-tracking')
            )
          ],
          { concurrency: 'unbounded' }
        );
        const tracking = yield* native('STL create', () =>
          SourceTracking.create({
            org,
            project,
            registry: access,
            subscribeSDREvents: false,
            ignoreConflicts: false
          })
        );
        if (orgId) yield* Ref.set(current, Option.some({ orgId, tracking }));
        return tracking;
      },
      (program, _expectedOrgId?: OrgId) => creation.withPermit(program)
    );
    const withTracking = <A, E>(
      options: { local?: boolean; remote?: boolean },
      use: (tracking: SourceTracking) => Effect.Effect<A, E>,
      expectedOrgId?: OrgId
    ) => {
      const program = getOrCreateTracking(expectedOrgId).pipe(Effect.flatMap(use));
      return options.local
        ? local.withPermit(options.remote ? remote.withPermit(program) : program)
        : remote.withPermit(program);
    };
    const rereadLocal = (tracking: SourceTracking) =>
      native('STL.ReReadLocalTrackingCache', () => tracking.reReadLocalTrackingCache());
    const rereadRemote = (tracking: SourceTracking) =>
      native('STL.ReReadRemoteTracking', () => tracking.reReadRemoteTracking());
    const rereadBoth = (tracking: SourceTracking) =>
      Effect.all([rereadLocal(tracking), rereadRemote(tracking)], { concurrency: 'unbounded' });
    const hasTracking = Effect.fn('SourceTrackingService.hasTracking')(function* (expectedOrgId?: OrgId) {
      if (expectedOrgId) yield* connections.getConnectionForOrg(expectedOrgId);
      return (yield* SubscriptionRef.get(orgRef)).tracksSource === true;
    });
    const getLocalChangesAsComponentSet = Effect.fn('SourceTrackingService.getLocalChangesAsComponentSet')(() =>
      withTracking({ local: true }, tracking =>
        rereadLocal(tracking).pipe(
          Effect.andThen(native('STL.LocalChangesAsComponentSet', () => tracking.localChangesAsComponentSet(false)))
        )
      )
    );
    const getRemoteNonDeletesAsComponentSet = Effect.fn('SourceTrackingService.getRemoteNonDeletesAsComponentSet')(
      (options: { applyIgnore: boolean }) =>
        withTracking({ remote: true }, tracking =>
          rereadRemote(tracking).pipe(
            Effect.andThen(
              native('STL.RemoteNonDeletesAsComponentSet', () => tracking.remoteNonDeletesAsComponentSet(options))
            )
          )
        )
    );
    const getRemoteDeletesAsComponentSet = Effect.fn('SourceTrackingService.getRemoteDeletesAsComponentSet')(() =>
      withTracking({ remote: true }, tracking =>
        rereadRemote(tracking).pipe(
          Effect.andThen(
            native('STL.RemoteDeletesAsComponentSet', () =>
              tracking.getChanges({ origin: 'remote', state: 'delete', format: 'ChangeResult' })
            )
          ),
          Effect.map(
            rows =>
              new ComponentSet(
                resolvedChanges(rows).map(row => ({ type: row.type, fullName: row.name })),
                tracking.registry
              )
          )
        )
      )
    );
    const resetRemoteTracking = Effect.fn('SourceTrackingService.resetRemoteTracking')(() =>
      withTracking({ remote: true }, tracking =>
        native('STL.ResetRemoteTracking', () => tracking.resetRemoteTracking())
      )
    );
    const getStatusWithRemoteChanges = Effect.fn('SourceTrackingService.getStatusWithRemoteChanges')(
      (options: SourceTrackingStatusOptions, expectedOrgId?: OrgId) =>
        withTracking(
          options,
          tracking =>
            Effect.gen(function* () {
              yield* Effect.all(
                [
                  ...(options.local ? [rereadLocal(tracking)] : []),
                  ...(options.remote ? [rereadRemote(tracking)] : [])
                ],
                { concurrency: 'unbounded' }
              );
              const status = yield* native('STL.GetStatus', () =>
                tracking.getStatus({ local: options.local === true, remote: options.remote === true })
              );
              if (options.remote) {
                const nonDeletes = yield* native('STL.RemoteNonDeletes', () =>
                  tracking.getChanges({ origin: 'remote', state: 'nondelete', format: 'ChangeResult' })
                );
                const deletes = yield* native('STL.RemoteDeletes', () =>
                  tracking.getChanges({ origin: 'remote', state: 'delete', format: 'ChangeResult' })
                );
                return { status, remoteChanges: resolvedChanges([...nonDeletes, ...deletes]) };
              }
              yield* Effect.annotateCurrentSpan({ statusRows: status.length });
              return { status, remoteChanges: [] };
            }),
          expectedOrgId
        )
    );
    const getStatus = Effect.fn('SourceTrackingService.getStatus')(function* (
      options: SourceTrackingStatusOptions,
      expectedOrgId?: OrgId
    ) {
      const result = yield* getStatusWithRemoteChanges(options, expectedOrgId);
      if (options.remote) {
        const snapshot = yield* SubscriptionRef.get(orgRef);
        const orgId =
          expectedOrgId ??
          snapshot.orgId ??
          Option.getOrUndefined(orgIdFromConnection(yield* connections.getConnection()));
        if (orgId) {
          const prepared = yield* recorder.prepareTrackingStatus(orgId, result.status, result.remoteChanges);
          yield* recorder.commitTrackingStatus(orgId, prepared);
          yield* descriptions.invalidateForTracking(orgId, prepared.references);
        }
      }
      return result.status;
    });
    const maybeApplyRemoteDeletesToLocal = Effect.fn('SourceTrackingService.maybeApplyRemoteDeletesToLocal')(() =>
      withTracking({ local: true, remote: true }, tracking =>
        Effect.gen(function* () {
          yield* rereadBoth(tracking);
          const deletes = yield* native('STL.RemoteDeletes', () =>
            tracking.getChanges({ origin: 'remote', state: 'delete', format: 'ChangeResult' })
          );
          const result = yield* native('STL.MaybeApplyRemoteDeletesToLocal', () =>
            tracking.maybeApplyRemoteDeletesToLocal(true)
          );
          const handled = HashSet.fromIterable(
            result.fileResponsesFromDelete.map(row => ({ type: row.type, fullName: row.fullName }))
          );
          const unhandled = resolvedChanges(deletes).filter(
            row => !HashSet.has(handled, { type: row.type, fullName: row.name })
          );
          if (unhandled.length > 0)
            yield* native('STL.AcknowledgeUnhandledRemoteDeletes', () =>
              tracking.updateRemoteTracking(
                unhandled.map(row => ({ type: row.type, fullName: row.name, state: ComponentStatus.Deleted })),
                true
              )
            );
          // Empty filePath preserves the existing output formatter's fullName fallback for missing local files.
          const synthetic: FileResponse[] = unhandled.map(row => ({
            type: row.type,
            fullName: row.name,
            state: ComponentStatus.Deleted,
            filePath: ''
          }));
          return {
            componentSetFromNonDeletes: result.componentSetFromNonDeletes,
            fileResponsesFromDelete: [...result.fileResponsesFromDelete, ...synthetic]
          };
        })
      )
    );
    const readConflicts = (tracking: SourceTracking) =>
      rereadBoth(tracking).pipe(Effect.andThen(native('STL.GetConflicts', () => tracking.getConflicts())));
    const getConflicts = Effect.fn('SourceTrackingService.getConflicts')((expectedOrgId?: OrgId) =>
      withTracking({ local: true, remote: true }, readConflicts, expectedOrgId)
    );
    const checkConflicts = Effect.fn('SourceTrackingService.checkConflicts')(
      (expectedOrgId?: OrgId, components?: ComponentSet) =>
        withTracking(
          { local: true, remote: true },
          tracking =>
            readConflicts(tracking).pipe(
              Effect.map(conflicts =>
                components
                  ? conflicts.filter(({ type, name }) => !type || !name || components.has({ type, fullName: name }))
                  : conflicts
              ),
              Effect.flatMap(conflicts => {
                if (conflicts.length === 0) return Effect.void;
                const details = conflicts
                  .slice(0, 30)
                  .map(row => `${row.type}:${row.name} (${(row.filenames ?? []).join(', ')})`);
                return channel
                  .appendToChannel(
                    [
                      'Conflicts detected',
                      ...details.map(detail => `  ${detail}`),
                      ...(conflicts.length > 30
                        ? [`  ... and ${conflicts.length - 30} more (only first 30 shown)`]
                        : [])
                    ].join('\n')
                  )
                  .pipe(
                    Effect.andThen(channel.getChannel),
                    Effect.tap(output => Effect.sync(() => output.show())),
                    Effect.andThen(Effect.fail(new SourceTrackingConflictError({ conflicts: details })))
                  );
              })
            ),
          expectedOrgId
        )
    );
    const maybeUpdateTrackingFromRetrieve = Effect.fn('SourceTrackingService.maybeUpdateTrackingFromRetrieve')(
      function* (result: RetrieveResult, expectedOrgId?: OrgId) {
        yield* Effect.annotateCurrentSpan({ fileResponseCount: result.getFileResponses().length });
        if (!(yield* hasTracking(expectedOrgId))) return;
        yield* withTracking(
          { local: true, remote: true },
          tracking =>
            native('STL.UpdateTrackingFromRetrieve', () => tracking.updateTrackingFromRetrieve(result)).pipe(
              Effect.tapError(Effect.logError)
            ),
          expectedOrgId
        );
      }
    );
    const maybeUpdateTrackingFromDeploy = Effect.fn('SourceTrackingService.maybeUpdateTrackingFromDeploy')(function* (
      result: DeployResult,
      expectedOrgId?: OrgId
    ) {
      if (!(yield* hasTracking(expectedOrgId))) return;
      yield* Effect.annotateCurrentSpan({ fileResponseCount: result.getFileResponses().length });
      yield* withTracking(
        { local: true, remote: true },
        tracking =>
          native('STL.UpdateTrackingFromDeploy', () => tracking.updateTrackingFromDeploy(result)).pipe(
            Effect.tapError(Effect.logError)
          ),
        expectedOrgId
      );
    });
    return Context.make(
      SourceTrackingService,
      SourceTrackingService.of({
        hasTracking,
        getLocalChangesAsComponentSet,
        getRemoteNonDeletesAsComponentSet,
        getRemoteDeletesAsComponentSet,
        resetRemoteTracking,
        getStatus,
        maybeApplyRemoteDeletesToLocal,
        getConflicts,
        checkConflicts,
        maybeUpdateTrackingFromRetrieve,
        maybeUpdateTrackingFromDeploy
      })
    ).pipe(
      Context.add(SourceTrackingResultUpdates, {
        maybeUpdateTrackingFromRetrieve: (result, org) => maybeUpdateTrackingFromRetrieve(result, org.orgId),
        maybeUpdateTrackingFromDeploy: (result, org) => maybeUpdateTrackingFromDeploy(result, org.orgId)
      })
    );
  })
).pipe(Layer.provideMerge(MetadataOperationOrgLayer));
