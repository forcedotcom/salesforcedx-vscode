/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import type { Connection } from '@salesforce/core';
import {
  ConnectionService,
  OrgId,
  TargetOrgRef,
  type DefaultOrgInfo,
  type ConnectionError,
  type InactiveOrgOperationError
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { setImmediate } from 'node:timers/promises';
import { makePreventOrgChanges } from '../../../src/core/targetOrgGuard.js';

const orgA = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const orgB = Schema.decodeUnknownSync(OrgId)('00D000000000002');
const makeConnection = (username?: string) =>
  ({
    getUsername: () => undefined,
    getAuthInfoFields: () => ({ orgId: orgA, username }),
    getConnectionOptions: () => ({})
  }) as unknown as Connection;
const connection = makeConnection();
const prevent = makePreventOrgChanges(orgId => `Changed target: ${orgId}`);
class CallerSetting extends Context.Service<CallerSetting, string>()('test/CallerSetting') {}

const connectionLayer = (getConnection: ConnectionService['Service']['getConnection']) =>
  Layer.mock(ConnectionService, { getConnection });
const graph = Layer.mergeAll(
  Layer.effect(
    TargetOrgRef,
    Effect.acquireRelease(SubscriptionRef.make<DefaultOrgInfo>({ orgId: orgA }), ref => PubSub.shutdown(ref.pubsub))
  ),
  connectionLayer(() => Effect.succeed(connection))
);

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect('preserves the caller value, service requirement and exact Scope', ({ expect }) =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const command = Effect.gen(function* () {
        return { setting: yield* CallerSetting, scope: yield* Scope.Scope };
      });
      const guarded: Effect.Effect<
        Effect.Success<typeof command>,
        ConnectionError | InactiveOrgOperationError,
        CallerSetting | Scope.Scope | TargetOrgRef | ConnectionService
      > = prevent(command);
      const value = yield* guarded.pipe(Effect.provideService(CallerSetting, 'caller'));
      expect(value).toEqual({ setting: 'caller', scope });
    })
  );

  effectTest.effect('subscribes before auth and retains a target switch completed before auth resolves', ({ expect }) =>
    Effect.gen(function* () {
      const ref = yield* TargetOrgRef;
      const auth = yield* Deferred.make<Connection>();
      const started = yield* Deferred.make<void>();
      const delayedAuth = connectionLayer(() =>
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(auth)))
      );
      const running = yield* prevent(Effect.never).pipe(Effect.provide(delayedAuth), Effect.forkScoped);
      yield* Deferred.await(started);
      yield* SubscriptionRef.set(ref, { orgId: orgB });
      yield* Deferred.succeed(auth, connection);
      const exit = yield* Fiber.await(running);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit))
        expect(exit.cause.reasons).toContainEqual(
          expect.objectContaining({
            _tag: 'Fail',
            error: expect.objectContaining({
              _tag: 'InactiveOrgOperationError',
              expectedOrgId: orgA,
              observedOrgId: orgB,
              message: `Changed target: ${orgA}`
            })
          })
        );
    })
  );

  effectTest.effect.each([false, true])(
    'joins slow command cleanup with cleanup defect=%s, like raceFirst',
    (cleanupDefect, { expect }) =>
      Effect.gen(function* () {
        const ref = yield* TargetOrgRef;
        const started = yield* Deferred.make<void>();
        const finalizing = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const defect = new Error('cleanup defect');
        const command = Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onExit(() =>
            Deferred.succeed(finalizing, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(cleanupDefect ? Effect.die(defect) : Effect.void)
            )
          )
        );
        const running = yield* prevent(command).pipe(Effect.forkScoped);
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined));
        yield* Deferred.await(started);
        yield* SubscriptionRef.set(ref, {});
        yield* Deferred.await(finalizing);
        yield* Effect.promise(() => setImmediate());
        expect(running.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        const exit = yield* Fiber.await(running);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          expect(exit.cause.reasons).toContainEqual(
            expect.objectContaining({
              _tag: 'Fail',
              error: expect.objectContaining({ _tag: 'InactiveOrgOperationError' })
            })
          );
          expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(false);
        }
      })
  );

  effectTest.effect('does not cancel on alias-only updates or the initial replay', ({ expect }) =>
    Effect.gen(function* () {
      const ref = yield* TargetOrgRef;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<string>();
      const command = Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)));
      const running = yield* prevent(command).pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      yield* SubscriptionRef.set(ref, { orgId: orgA, alias: 'new alias' });
      yield* Deferred.succeed(release, 'completed');
      expect(yield* Fiber.join(running)).toBe('completed');
    })
  );

  effectTest.effect(
    'preserves the original command error instead of converting it into an org-change failure',
    ({ expect }) =>
      Effect.gen(function* () {
        const failure = { _tag: 'CallerFailure' as const, value: 'original' };
        const exit = yield* prevent(Effect.fail(failure)).pipe(Effect.exit);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit))
          expect(exit.cause.reasons.some(reason => reason._tag === 'Fail' && reason.error === failure)).toBe(true);
      })
  );

  effectTest.effect('does not infer a different user from enrichment when auth exposes no username', ({ expect }) =>
    Effect.gen(function* () {
      const ref = yield* TargetOrgRef;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<string>();
      const completed = vi.fn();
      const command = Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)));
      const running = yield* prevent(command).pipe(
        Effect.tap(value => Effect.sync(() => completed(value))),
        Effect.forkScoped
      );
      yield* Deferred.await(started);
      yield* SubscriptionRef.set(ref, { orgId: orgA, username: 'first@example.com' });
      yield* Effect.promise(() => setImmediate());
      expect(completed).not.toHaveBeenCalled();
      yield* Deferred.succeed(release, 'completed');
      yield* Fiber.join(running);
      expect(completed).toHaveBeenCalledExactlyOnceWith('completed');
    })
  );

  effectTest.effect(
    'uses the authenticated username fallback, ignoring alias/casing updates but cancelling a different user in the same org',
    ({ expect }) =>
      Effect.gen(function* () {
        const ref = yield* TargetOrgRef;
        yield* SubscriptionRef.set(ref, { orgId: orgA, username: 'first@example.com' });
        const auth = connectionLayer(() => Effect.succeed(makeConnection('First@Example.com')));
        const started = yield* Deferred.make<void>();
        const command = Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
        const completed = vi.fn();
        const running = yield* prevent(command).pipe(
          Effect.provide(auth),
          Effect.exit,
          Effect.tap(exit => Effect.sync(() => completed(exit))),
          Effect.forkScoped
        );
        yield* Deferred.await(started);
        yield* SubscriptionRef.set(ref, { orgId: orgA, username: 'FIRST@example.com', alias: 'new alias' });
        yield* Effect.promise(() => setImmediate());
        expect(completed).not.toHaveBeenCalled();
        yield* SubscriptionRef.set(ref, { orgId: orgA, username: 'second@example.com' });
        yield* Effect.promise(() => vi.waitFor(() => expect(completed).toHaveBeenCalledOnce()));
        expect(completed.mock.calls[0][0]).toMatchObject({
          _tag: 'Failure',
          cause: {
            reasons: expect.arrayContaining([
              expect.objectContaining({
                _tag: 'Fail',
                error: expect.objectContaining({
                  _tag: 'InactiveOrgOperationError',
                  expectedOrgId: orgA,
                  observedOrgId: orgA
                })
              })
            ])
          }
        });
        yield* Fiber.join(running);
      })
  );
});
