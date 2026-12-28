/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { CliId, TargetOrgRef, type DefaultOrgInfoSchema } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { OrgChanges, orgLayers } from '../../../src/core/defaultOrgRef.js';

it.layer(orgLayers, { buildPerTest: true })(effectTest => {
  effectTest.effect('serializes writes through callback acknowledgment, even when the caller cancels', ({ expect }) =>
    Effect.gen(function* () {
      const changes = yield* OrgChanges;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const mirror: (typeof DefaultOrgInfoSchema.Encoded)[] = [];
      const stop = yield* changes.subscribe(async org => {
        if (org.username === 'first') {
          entered.resolve();
          await release.promise;
        }
        mirror.push(org);
      });
      const first = yield* changes.update(() => Effect.succeed({ username: 'first' })).pipe(Effect.forkScoped);
      // Release the uninterruptible callback before the scope tries to join the writer.
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve));
      yield* Effect.promise(() => entered.promise);
      const cancelled = yield* Fiber.interrupt(first).pipe(Effect.forkScoped);
      const second = yield* changes.clear.pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      expect(mirror).toEqual([{}]);
      expect(second.pollUnsafe()).toBeUndefined();
      release.resolve();
      yield* Fiber.join(cancelled);
      yield* Fiber.join(second);
      expect(mirror).toEqual([{}, { username: 'first' }, {}]);
      yield* stop.stop;
    })
  );

  effectTest.effect('clears org fields while preserving telemetry identity', ({ expect }) =>
    Effect.gen(function* () {
      const cliId = Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001');
      const changes = yield* OrgChanges;
      yield* changes.update(() => Effect.succeed({ username: 'org-user', cliId, webUserId: 'web-user' }));
      yield* changes.clear;
      expect(yield* changes.snapshot).toEqual({ cliId, webUserId: 'web-user' });
    })
  );

  effectTest.effect('acknowledges equal writes and removes a subscriber whose initial snapshot fails', ({ expect }) =>
    Effect.gen(function* () {
      const failed = vi.fn(() => Promise.reject(new Error('snapshot failed')));
      const changes = yield* OrgChanges;
      expect(Exit.isFailure(yield* changes.subscribe(failed).pipe(Effect.exit))).toBe(true);
      const seen: (typeof DefaultOrgInfoSchema.Encoded)[] = [];
      yield* changes.subscribe(org => {
        seen.push(org);
        return Promise.resolve();
      });
      yield* changes.update(() => Effect.succeed({}));
      expect(seen).toEqual([{}, {}]);
      expect(failed).toHaveBeenCalledTimes(1);
      expect(yield* TargetOrgRef.pipe(Effect.flatMap(SubscriptionRef.get))).toEqual({});
    })
  );
});

it.effect('keeps separate acquired graphs independent', ({ expect }) =>
  Effect.gen(function* () {
    const first = Context.get(yield* Layer.build(orgLayers), OrgChanges);
    const second = Context.get(yield* Layer.build(orgLayers), OrgChanges);
    yield* first.update(() => Effect.succeed({ username: 'first' }));
    expect(yield* second.snapshot).toEqual({});
  })
);
