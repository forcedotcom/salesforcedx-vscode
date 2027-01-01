/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { Org } from '@salesforce/core';
import type { SourceTracking } from '@salesforce/source-tracking';
import {
  ConfigService,
  ConnectionService,
  MetadataRegistryService,
  ProjectService,
  SourceTrackingError,
  SourceTrackingNotEnabledError,
  TargetOrgRef,
  type OrgId,
  type SourceTrackingOperationError,
  type SourceTrackingStatusOptions
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Semaphore from 'effect/Semaphore';
import * as SubscriptionRef from 'effect/SubscriptionRef';
// Match the SDK's project-path cache key.
import { normalize } from 'node:path';
import { unknownToErrorCause } from './shared.js';
import { releaseSourceTrackingShadowRepo } from './sourceTrackingShadowRepoLifecycle.js';

export const runSourceTracking = <A>(name: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: error => new SourceTrackingError(unknownToErrorCause(error)) }).pipe(
    Effect.withSpan(name)
  );

export class SourceTrackingFactory extends Context.Service<
  SourceTrackingFactory,
  { readonly create: (expectedOrgId?: OrgId) => Effect.Effect<SourceTracking, SourceTrackingOperationError> }
>()('@salesforce/vscode-services/internal/SourceTrackingFactory') {}

export const SourceTrackingFactoryLayer = Layer.effect(
  SourceTrackingFactory,
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const projects = yield* ProjectService;
    const config = yield* ConfigService;
    const registry = yield* MetadataRegistryService;
    const orgRef = yield* TargetOrgRef;
    return {
      create: Effect.fnUntraced(function* (expectedOrgId?: OrgId) {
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
            runSourceTracking('Org.create', () => Org.create({ connection, aggregator })),
            Effect.promise(() => import('@salesforce/source-tracking')).pipe(
              Effect.withSpan('import @salesforce/source-tracking')
            )
          ],
          { concurrency: 'unbounded' }
        );
        return yield* runSourceTracking('STL create', () =>
          SourceTracking.create({
            org,
            project,
            registry: access,
            subscribeSDREvents: false,
            ignoreConflicts: false
          })
        );
      })
    };
  })
);

const makeSourceTrackingSession = Effect.gen(function* () {
  const factory = yield* SourceTrackingFactory;
  const orgRef = yield* TargetOrgRef;
  const creation = yield* Semaphore.make(1);
  const local = yield* Semaphore.make(1);
  const remote = yield* Semaphore.make(1);
  const current = yield* Ref.make(Option.none<{ orgId: OrgId; tracking: SourceTracking }>());

  /** Cache by org ID, as before the Effect migration. SDK caches retain their native lifecycle. */
  const getOrCreateTracking = Effect.fn('SourceTrackingService.getOrCreateTracking')(
    function* (expectedOrgId?: OrgId) {
      const orgId = expectedOrgId ?? (yield* SubscriptionRef.get(orgRef)).orgId;
      const cached = yield* Ref.get(current);
      if (Option.isSome(cached) && cached.value.orgId === orgId) return cached.value.tracking;

      const tracking = yield* factory.create(expectedOrgId);
      if (orgId) yield* Ref.set(current, Option.some({ orgId, tracking }));
      return tracking;
    },
    (program, _expectedOrgId?: OrgId) => creation.withPermit(program)
  );

  const withTracking = <A, E>(
    options: SourceTrackingStatusOptions,
    use: (tracking: SourceTracking) => Effect.Effect<A, E>,
    expectedOrgId?: OrgId
  ) => {
    const program = getOrCreateTracking(expectedOrgId).pipe(Effect.flatMap(use));
    return options.local
      ? local.withPermit(options.remote ? remote.withPermit(program) : program)
      : remote.withPermit(program);
  };
  return { withTracking };
});

/** Share one SDK tracker for the active org and serialize access to its local and remote state. */
export class SourceTrackingSession extends Context.Service<
  SourceTrackingSession,
  Effect.Success<typeof makeSourceTrackingSession>
>()('@salesforce/vscode-services/internal/SourceTrackingSession') {}

export const SourceTrackingSessionLayer = Layer.effect(SourceTrackingSession, makeSourceTrackingSession);
