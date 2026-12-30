/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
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
  ConnectionService,
  SourceTrackingConflictError,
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
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { OrgMetadataCatalogRecorder } from '../orgCatalog/orgMetadataCatalogRecorder.js';
import { MetadataDescribeInvalidation } from './metadataDescribeService.js';
import { MetadataOperationOrgLayer, type MetadataOperationOrgSnapshot } from './metadataOperationOrg.js';
import {
  SourceTrackingFactoryLayer,
  SourceTrackingSession,
  SourceTrackingSessionLayer,
  runSourceTracking as native
} from './sourceTrackingSession.js';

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
const rereadLocal = (tracking: SourceTracking) =>
  native('STL.ReReadLocalTrackingCache', () => tracking.reReadLocalTrackingCache());
const rereadRemote = (tracking: SourceTracking) =>
  native('STL.ReReadRemoteTracking', () => tracking.reReadRemoteTracking());
const rereadBoth = (tracking: SourceTracking) =>
  Effect.all([rereadLocal(tracking), rereadRemote(tracking)], { concurrency: 'unbounded' });
const readConflicts = (tracking: SourceTracking) =>
  rereadBoth(tracking).pipe(Effect.andThen(native('STL.GetConflicts', () => tracking.getConflicts())));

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
    const descriptions = yield* MetadataDescribeInvalidation;
    const recorder = yield* OrgMetadataCatalogRecorder;
    const channel = yield* ChannelService;
    const orgRef = yield* TargetOrgRef;
    const { withTracking } = yield* SourceTrackingSession;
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
    const getConflicts = Effect.fn('SourceTrackingService.getConflicts')((expectedOrgId?: OrgId) =>
      withTracking({ local: true, remote: true }, readConflicts, expectedOrgId)
    );
    const checkConflicts = Effect.fn('SourceTrackingService.checkConflicts')(
      (expectedOrgId?: OrgId, components?: ComponentSet) =>
        withTracking(
          { local: true, remote: true },
          Effect.fnUntraced(function* (tracking) {
            const conflicts = yield* readConflicts(tracking);
            const relevant = components
              ? conflicts.filter(({ type, name }) => !type || !name || components.has({ type, fullName: name }))
              : conflicts;
            if (relevant.length === 0) return;

            const details = relevant
              .slice(0, 30)
              .map(({ type, name, filenames }) => `${type}:${name} (${(filenames ?? []).join(', ')})`);
            yield* channel.appendToChannel(
              [
                'Conflicts detected',
                ...details.map(detail => `  ${detail}`),
                ...(relevant.length > 30 ? [`  ... and ${relevant.length - 30} more (only first 30 shown)`] : [])
              ].join('\n')
            );
            const output = yield* channel.getChannel;
            output.show();
            return yield* new SourceTrackingConflictError({ conflicts: details });
          }),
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
).pipe(
  Layer.provide(SourceTrackingSessionLayer.pipe(Layer.provide(SourceTrackingFactoryLayer))),
  Layer.provideMerge(MetadataOperationOrgLayer)
);
