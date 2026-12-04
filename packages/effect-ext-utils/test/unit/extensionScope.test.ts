/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Cause from 'effect/Cause';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Scope from 'effect/Scope';
import { closeExtensionScope, getExtensionScope } from '../../src/extensionScope';

describe('extension scope cleanup', () => {
  afterEach(() => closeExtensionScope().pipe(Effect.runPromise));

  it('retains cleanup defects, attempts every finalizer, and releases the cached scope for retry', () =>
    Effect.gen(function* () {
      const scope = yield* getExtensionScope();
      const cleanup = vi.fn();
      const retryCleanup = vi.fn();
      const defect = 'scope cleanup failed';
      yield* Scope.addFinalizer(scope, Effect.sync(cleanup));
      yield* Scope.addFinalizer(scope, Effect.die(defect));

      const exit = yield* closeExtensionScope().pipe(Effect.exit);
      Exit.match(exit, {
        onFailure: cause =>
          expect(cause.reasons.filter(Cause.isDieReason).map(reason => reason.defect)).toEqual([defect]),
        onSuccess: () => expect.fail('scope close must retain the cleanup defect')
      });
      expect(cleanup).toHaveBeenCalledOnce();

      const retryScope = yield* getExtensionScope();
      expect(retryScope).not.toBe(scope);
      yield* Scope.addFinalizer(retryScope, Effect.sync(retryCleanup));
      expect(retryCleanup).not.toHaveBeenCalled();
      yield* closeExtensionScope();
      yield* closeExtensionScope();
      expect(retryCleanup).toHaveBeenCalledOnce();
      expect(cleanup).toHaveBeenCalledOnce();
    }).pipe(Effect.runPromise));

  it('does not clear a replacement scope when an overlapping close finishes', () =>
    Effect.gen(function* () {
      const scope = yield* getExtensionScope();
      const closing = yield* Deferred.make<void>();
      const finishClosing = yield* Deferred.make<void>();
      const cleanup = vi.fn();
      yield* Scope.addFinalizer(
        scope,
        Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(finishClosing)))
      );
      const firstClose = yield* closeExtensionScope().pipe(Effect.forkChild);
      yield* Deferred.await(closing);
      yield* closeExtensionScope();
      const replacement = yield* getExtensionScope();
      expect(replacement).not.toBe(scope);
      yield* Scope.addFinalizer(replacement, Effect.sync(cleanup));
      yield* Deferred.succeed(finishClosing, undefined);
      yield* Fiber.join(firstClose);
      expect(yield* getExtensionScope()).toBe(replacement);
      expect(cleanup).not.toHaveBeenCalled();
      yield* closeExtensionScope();
      expect(cleanup).toHaveBeenCalledOnce();
    }).pipe(Effect.runPromise));
});
