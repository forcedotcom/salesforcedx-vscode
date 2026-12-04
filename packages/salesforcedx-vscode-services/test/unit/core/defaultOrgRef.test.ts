/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { CliId, TargetOrgRef, type DefaultOrgInfoSchema } from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { OrgChanges, orgLayers } from '../../../src/core/defaultOrgRef.js';

it('serializes writes through callback acknowledgment, even when the caller cancels', async () => {
  const runtime = ManagedRuntime.make(orgLayers);
  try {
    await runtime.runPromise(
      Effect.gen(function* () {
        const changes = yield* OrgChanges;
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const mirror: (typeof DefaultOrgInfoSchema.Encoded)[] = [];
        const stop = yield* changes.subscribe(async org => {
          if (org.username === 'first') {
            await Effect.runPromise(Deferred.succeed(entered, undefined));
            await Effect.runPromise(Deferred.await(release));
          }
          mirror.push(org);
        });
        const first = yield* changes.update(() => Effect.succeed({ username: 'first' })).pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        const cancelled = yield* Fiber.interrupt(first).pipe(Effect.forkChild);
        const second = yield* changes.clear.pipe(Effect.forkChild);
        yield* Effect.yieldNow;
        expect(mirror).toEqual([{}]);
        expect(second.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(cancelled);
        yield* Fiber.join(second);
        expect(mirror).toEqual([{}, { username: 'first' }, {}]);
        yield* stop.stop;
      })
    );
  } finally {
    await runtime.dispose();
  }
});

it('clears org fields while preserving telemetry identity', async () => {
  const runtime = ManagedRuntime.make(orgLayers);
  const cliId = Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001');
  try {
    const changes = await runtime.runPromise(OrgChanges);
    await runtime.runPromise(
      changes.update(() => Effect.succeed({ username: 'org-user', cliId, webUserId: 'web-user' }))
    );
    await runtime.runPromise(changes.clear);
    expect(await runtime.runPromise(changes.snapshot)).toEqual({ cliId, webUserId: 'web-user' });
  } finally {
    await runtime.dispose();
  }
});

it('acknowledges equal writes and removes a subscriber whose initial snapshot fails', async () => {
  const runtime = ManagedRuntime.make(orgLayers);
  const failed = vi.fn(() => Promise.reject(new Error('snapshot failed')));
  try {
    const changes = await runtime.runPromise(OrgChanges);
    expect(Exit.isFailure(await runtime.runPromiseExit(changes.subscribe(failed)))).toBe(true);
    const seen: (typeof DefaultOrgInfoSchema.Encoded)[] = [];
    await runtime.runPromise(
      changes.subscribe(org => {
        seen.push(org);
        return Promise.resolve();
      })
    );
    await runtime.runPromise(changes.update(() => Effect.succeed({})));
    expect(seen).toEqual([{}, {}]);
    expect(failed).toHaveBeenCalledTimes(1);
    const ref = await runtime.runPromise(TargetOrgRef);
    expect(await runtime.runPromise(SubscriptionRef.get(ref))).toEqual({});
  } finally {
    await runtime.dispose();
  }
});

it('keeps separate acquired graphs independent', async () => {
  const first = ManagedRuntime.make(orgLayers);
  const second = ManagedRuntime.make(orgLayers);
  try {
    await first.runPromise(OrgChanges.use(changes => changes.update(() => Effect.succeed({ username: 'first' }))));
    expect(await second.runPromise(OrgChanges.use(changes => changes.snapshot))).toEqual({});
  } finally {
    await Promise.all([first.dispose(), second.dispose()]);
  }
});
