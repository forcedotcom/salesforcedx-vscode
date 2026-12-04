/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { DefaultOrgInfoSchema, TargetOrgRef, type DefaultOrgInfo } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as SubscriptionRef from 'effect/SubscriptionRef';

/** One carrier per graph, shared with the compatibility host. */
const TargetOrgRefLayer = Layer.effect(
  TargetOrgRef,
  Effect.acquireRelease(SubscriptionRef.make<DefaultOrgInfo>({}), ref => PubSub.shutdown(ref.pubsub))
);

type OrgCallback = (snapshot: typeof DefaultOrgInfoSchema.Encoded) => Promise<void>;
const preserveTelemetry = (current: DefaultOrgInfo): DefaultOrgInfo => ({
  ...(current.webUserId ? { webUserId: current.webUserId } : {}),
  ...(current.cliId ? { cliId: current.cliId } : {})
});

/** Serialize ref writes and acknowledged V3 mirrors without introducing another org state. */
export class OrgChanges extends Context.Service<
  OrgChanges,
  {
    readonly snapshot: Effect.Effect<DefaultOrgInfo>;
    readonly update: (change: (current: DefaultOrgInfo) => Effect.Effect<DefaultOrgInfo>) => Effect.Effect<void>;
    readonly clear: Effect.Effect<void>;
    readonly subscribe: (callback: OrgCallback) => Effect.Effect<{ readonly stop: Effect.Effect<void> }>;
  }
>()('@salesforce/vscode-services/internal/OrgChanges') {}

const OrgChangesLayer = Layer.effect(
  OrgChanges,
  Effect.gen(function* () {
    const orgRef = yield* TargetOrgRef;
    const permit = yield* Semaphore.make(1);
    const callbacks = yield* Ref.make<readonly OrgCallback[]>([]);
    const publish = Effect.fn('OrgChanges.publish')(function* (next: DefaultOrgInfo) {
      const current = yield* SubscriptionRef.get(orgRef);
      if (!Schema.toEquivalence(DefaultOrgInfoSchema)(current, next)) yield* SubscriptionRef.set(orgRef, next);
      // Equal writes repair local-only V3 mutations without republishing V4 changes.
      yield* Ref.get(callbacks).pipe(
        Effect.flatMap(values =>
          Effect.forEach(
            values,
            callback => Effect.promise(() => callback(Schema.encodeSync(DefaultOrgInfoSchema)(next))),
            { discard: true }
          )
        )
      );
    });
    const update = Effect.fn('OrgChanges.update')(
      (change: (current: DefaultOrgInfo) => Effect.Effect<DefaultOrgInfo>) =>
        SubscriptionRef.get(orgRef).pipe(
          Effect.flatMap(change),
          Effect.flatMap(publish),
          Effect.uninterruptible,
          program => permit.withPermit(program)
        )
    );
    const remove = (callback: OrgCallback) =>
      Ref.update(callbacks, values => values.filter(value => value !== callback));
    yield* Effect.addFinalizer(() => permit.withPermit(Ref.set(callbacks, [])));
    return OrgChanges.of({
      snapshot: permit.withPermit(SubscriptionRef.get(orgRef)),
      update,
      clear: update(current => Effect.succeed(preserveTelemetry(current))),
      subscribe: Effect.fn('OrgChanges.subscribe')((callback: OrgCallback) =>
        permit.withPermit(
          Effect.uninterruptible(
            Effect.gen(function* () {
              const current = yield* SubscriptionRef.get(orgRef);
              yield* Ref.update(callbacks, values => [...values, callback]);
              yield* Effect.promise(() => callback(Schema.encodeSync(DefaultOrgInfoSchema)(current))).pipe(
                Effect.onError(() => remove(callback))
              );
              return { stop: permit.withPermit(Effect.uninterruptible(remove(callback))) };
            })
          )
        )
      )
    });
  })
);

/** Stable identity shared by Config, Connection, watchers and the compatibility host. */
export const orgLayers = OrgChangesLayer.pipe(Layer.provideMerge(TargetOrgRefLayer));
