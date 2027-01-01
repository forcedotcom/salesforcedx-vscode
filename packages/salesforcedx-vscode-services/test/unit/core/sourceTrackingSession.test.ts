/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import type { SourceTracking } from '@salesforce/source-tracking';
import { OrgId, TargetOrgRef, type DefaultOrgInfo } from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import {
  SourceTrackingFactory,
  SourceTrackingSession,
  SourceTrackingSessionLayer
} from '../../../src/core/sourceTrackingSession.js';

it.effect('serializes local work while allowing independent remote work and sharing tracking creation', ({ expect }) =>
  Effect.gen(function* () {
    const creating = yield* Deferred.make<void>();
    const allowCreation = yield* Deferred.make<void>();
    const localStarted = yield* Deferred.make<void>();
    const finishLocal = yield* Deferred.make<void>();
    const secondLocalStarted = yield* Deferred.make<void>();
    // Only the instance identity matters to the session; the test never calls SDK methods.
    const tracking = {} as SourceTracking;
    const create = vi.fn(() =>
      Deferred.succeed(creating, undefined).pipe(Effect.andThen(Deferred.await(allowCreation)), Effect.as(tracking))
    );
    const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
    const session = SourceTrackingSessionLayer.pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(SourceTrackingFactory, { create }),
          Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>({ orgId, tracksSource: true }))
        )
      )
    );

    yield* Effect.gen(function* () {
      const { withTracking } = yield* SourceTrackingSession;
      const local = yield* withTracking({ local: true }, instance =>
        Deferred.succeed(localStarted, undefined).pipe(Effect.andThen(Deferred.await(finishLocal)), Effect.as(instance))
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(creating);

      const remote = yield* withTracking({ remote: true }, Effect.succeed).pipe(
        Effect.forkScoped({ startImmediately: true })
      );
      yield* Deferred.succeed(allowCreation, undefined);
      yield* Deferred.await(localStarted);

      const secondLocal = yield* withTracking({ local: true }, instance =>
        Deferred.succeed(secondLocalStarted, undefined).pipe(Effect.as(instance))
      ).pipe(Effect.forkScoped({ startImmediately: true }));
      expect(yield* Fiber.join(remote)).toBe(tracking);
      expect(yield* Deferred.isDone(secondLocalStarted)).toBe(false);
      expect(create).toHaveBeenCalledTimes(1);

      yield* Deferred.succeed(finishLocal, undefined);
      expect(yield* Fiber.join(local)).toBe(tracking);
      expect(yield* Fiber.join(secondLocal)).toBe(tracking);
    }).pipe(Effect.provide(session));
  })
);
