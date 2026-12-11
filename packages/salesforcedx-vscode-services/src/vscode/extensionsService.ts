/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import type * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';

/** Private provider state; presence/enabled changes are distinct from extension activation. */
export class ExtensionsService extends Context.Service<
  ExtensionsService,
  {
    readonly changes: Stream.Stream<ReadonlySet<string>>;
    readonly get: Effect.Effect<ReadonlySet<string>>;
    readonly isInstalled: (id: string) => Effect.Effect<boolean>;
  }
>()('@salesforce/vscode-services/internal/ExtensionsService') {}

const snapshot = (): ReadonlySet<string> => new Set(vscode.extensions.all.map(extension => extension.id));
export const ExtensionsServiceLayer = Layer.effect(
  ExtensionsService,
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    const ref = yield* Effect.acquireRelease(SubscriptionRef.make(snapshot()), value => PubSub.shutdown(value.pubsub));
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vscode.extensions.onDidChange(() => {
          if (PubSub.isShutdownUnsafe(ref.pubsub)) return;
          // Native callbacks publish before returning, as in the V3 service; no detached runner/fiber.
          pipe(ref, SubscriptionRef.set(snapshot()), Effect.runSyncWith(context));
        })
      ),
      listener =>
        Effect.sync(() => {
          listener.dispose();
        })
    );
    // Capture changes that happened synchronously while the listener was being installed.
    yield* SubscriptionRef.set(ref, snapshot());
    return ExtensionsService.of({
      changes: SubscriptionRef.changes(ref),
      get: SubscriptionRef.get(ref),
      isInstalled: Effect.fn('ExtensionsService.isInstalled')((id: string) =>
        SubscriptionRef.get(ref).pipe(Effect.map(ids => ids.has(id)))
      )
    });
  })
);
