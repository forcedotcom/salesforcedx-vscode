/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { UserCancellationError } from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as vscode from 'vscode';
import { expectTypeOf } from 'vitest';
import {
  withCancellableProgress,
  withCancellableProgressReporting,
  withProgress,
  withProgressReporting
} from '../../../../src/vscode/prompts/promptProgress.js';

class CallerValue extends Context.Service<CallerValue, { readonly value: string }>()('test/PromptCallerValue') {}
class CallerFailure extends Schema.TaggedError<CallerFailure>()('CallerFailure', { message: Schema.String }) {}

describe.each([false, true])('progress reporting (cancellable: %s)', cancellable => {
  it.effect('reports without interrupting work on button cancellation', ({ expect }) =>
    Effect.gen(function* () {
      const host = createHost();
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const program = withProgressReporting('Working', { cancellable, interruptOnCancel: false })((progress, token) =>
        Effect.gen(function* () {
          const caller = yield* CallerValue;
          progress.report({ message: caller.value });
          expect(token).toBe(host.token);
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          return { value: caller.value, cancelled: token.isCancellationRequested };
        })
      );
      expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<CallerValue>();
      const running = yield* program.pipe(Effect.provideService(CallerValue, { value: 'caller' }), Effect.forkScoped);
      yield* Deferred.await(started);
      host.cancel();
      expect(running.pollUnsafe()).toBeUndefined();
      expect(host.isClosed()).toBe(false);
      expect(host.listenerCount()).toBe(0);
      expect(host.progress.report).toHaveBeenCalledWith({ message: 'caller' });
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(running)).toEqual({ value: 'caller', cancelled: true });
      expect(host.isClosed()).toBe(true);
    })
  );

  it.effect('real interruption awaits cleanup with cooperative reporting', ({ expect }) =>
    Effect.gen(function* () {
      const host = createHost();
      const started = yield* Deferred.make<void>();
      const finalizing = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const running = yield* withProgressReporting('Working', { cancellable, interruptOnCancel: false })(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onExit(() => Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))))
        )
      ).pipe(Effect.forkScoped);
      yield* Effect.gen(function* () {
        yield* Deferred.await(started);
        yield* Fiber.interrupt(running).pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.await(finalizing);
        expect(running.pollUnsafe()).toBeUndefined();
        expect(host.isClosed()).toBe(false);
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
      const exit = yield* Fiber.await(running);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(host.isClosed()).toBe(true);
    })
  );
});

it.effect('preserves cooperative failure and caller Scope, including an already cancelled token', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    host.cancel();
    const failure = new CallerFailure({ message: 'Server failed after cancel' });
    const scope = yield* Effect.scope;
    const program = withProgressReporting('Working', { cancellable: true, interruptOnCancel: false })(
      (_progress, token) =>
        Effect.gen(function* () {
          expect(yield* Scope.Scope).toBe(scope);
          expect(token.isCancellationRequested).toBe(true);
          return yield* failure;
        })
    );
    expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<Scope.Scope>();
    expect(yield* program.pipe(Effect.flip)).toBe(failure);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('defaults reporting to interrupting button cancellation', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    host.cancel();
    const build = vi.fn(() => Effect.succeed('unexpected'));
    const exit = yield* withProgressReporting('Working', { cancellable: true })(build).pipe(Effect.exit);
    expect(failureReasons(exit)).toEqual([
      expect.objectContaining({ _tag: 'Fail', error: expect.any(UserCancellationError) })
    ]);
    expect(build).not.toHaveBeenCalled();
  })
);

const createHost = (onListenerDispose?: () => void) => {
  let cancelled = false;
  let closed = false;
  const listeners = new Set<() => void>();
  const listenerDisposed = vi.fn();
  const token: vscode.CancellationToken = {
    get isCancellationRequested() {
      return cancelled;
    },
    onCancellationRequested: listener => {
      const invoke = () => {
        listener(undefined);
      };
      listeners.add(invoke);
      return {
        dispose: () => {
          listeners.delete(invoke);
          listenerDisposed();
          onListenerDispose?.();
        }
      };
    }
  };
  const progress = { report: vi.fn() };
  vi.mocked(vscode.window.withProgress).mockImplementation(async (_options, task) => {
    const result = await task(progress, token);
    closed = true;
    return result;
  });
  return {
    token,
    progress,
    listenerDisposed,
    isClosed: () => closed,
    listenerCount: () => listeners.size,
    cancel: () => {
      cancelled = true;
      listeners.forEach(listener => listener());
    }
  };
};
const failureReasons = <A, E>(exit: Exit.Exit<A, E>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  return Exit.isFailure(exit) ? exit.cause.reasons : [];
};

it.effect('preserves caller values, typed errors, required services and tracing', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const failure = new CallerFailure({ message: 'Caller rejected' });
    const program = withCancellableProgressReporting(
      'Working',
      vscode.ProgressLocation.Window
    )((progress, token) =>
      Effect.gen(function* () {
        const caller = yield* CallerValue;
        const span = yield* Effect.currentSpan.pipe(Effect.orDie);
        progress.report({ increment: 50, message: caller.value });
        expect(token).toBe(host.token);
        if (caller.value === 'fail') return yield* failure;
        return { value: caller.value, span: span.name, literal: 'result' as const };
      })
    );
    expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<CallerValue>();
    expectTypeOf<Effect.Error<typeof program>>().toEqualTypeOf<CallerFailure | UserCancellationError>();
    expectTypeOf<Effect.Success<typeof program>>().toEqualTypeOf<{ value: string; span: string; literal: 'result' }>();
    expect(
      yield* program.pipe(Effect.provideService(CallerValue, { value: 'caller' }), Effect.withSpan('caller.span'))
    ).toEqual({
      value: 'caller',
      span: 'caller.span',
      literal: 'result'
    });
    expect(host.progress.report).toHaveBeenCalledWith({ increment: 50, message: 'caller' });
    expect(vscode.window.withProgress).toHaveBeenCalledWith(
      { title: 'Working', location: vscode.ProgressLocation.Window, cancellable: true },
      expect.any(Function)
    );
    expect(host.isClosed()).toBe(true);
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
    expect(
      yield* program.pipe(
        Effect.provideService(CallerValue, { value: 'fail' }),
        Effect.withSpan('caller.failure'),
        Effect.flip
      )
    ).toBe(failure);
  })
);

it.effect(
  'retains caller Scope requirements and uses the supplied scope rather than a new progress scope',
  ({ expect }) =>
    Effect.gen(function* () {
      createHost();
      const program = withCancellableProgress('Scoped')(Scope.Scope);
      expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<Scope.Scope>();
      const scope = yield* Effect.scope;
      expect(yield* program).toBe(scope);
    })
);

it.effect('keeps non-cancellable progress error types unchanged and closes it on typed failure', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const error = new CallerFailure({ message: 'Failed' });
    const program = withProgress('Working')(Effect.fail(error));
    expectTypeOf<Effect.Error<typeof program>>().toEqualTypeOf<CallerFailure>();
    expect(yield* program.pipe(Effect.flip)).toBe(error);
    expect(host.listenerCount()).toBe(0);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('does not start the caller program when the native token is already cancelled', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    host.cancel();
    const build = vi.fn(() => Effect.succeed('unexpected'));
    const exit = yield* withCancellableProgressReporting('Working')(build).pipe(Effect.exit);
    expect(
      failureReasons(exit).some(reason => reason._tag === 'Fail' && reason.error instanceof UserCancellationError)
    ).toBe(true);
    expect(build).not.toHaveBeenCalled();
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('keeps progress open and the caller pending until cancelled work finishes its slow finalizer', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const started = yield* Deferred.make<void>();
    const finalizing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const program = Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Effect.never),
      Effect.onExit(() => Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))))
    );
    const running = yield* withCancellableProgress('Working')(program).pipe(Effect.forkScoped);
    yield* Effect.gen(function* () {
      yield* Deferred.await(started);
      host.cancel();
      host.cancel();
      yield* Deferred.await(finalizing);
      expect(running.pollUnsafe()).toBeUndefined();
      expect(host.isClosed()).toBe(false);
      expect(host.listenerDisposed).not.toHaveBeenCalled();
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    const exit = yield* Fiber.await(running);
    expect(
      failureReasons(exit).some(reason => reason._tag === 'Fail' && reason.error instanceof UserCancellationError)
    ).toBe(true);
    expect(host.isClosed()).toBe(true);
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
    expect(host.listenerCount()).toBe(0);
    expect(() => host.cancel()).not.toThrow();
  })
);

it.effect('runs typed cleanup on button cancellation and returns the native race winner', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const started = yield* Deferred.make<void>();
    const cleanup = new CallerFailure({ message: 'Cleanup rejected' });
    const finalized = vi.fn();
    const running = yield* withCancellableProgress('Working')(
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onExit(() => Effect.sync(finalized).pipe(Effect.andThen(Effect.fail(cleanup))))
      )
    ).pipe(Effect.forkScoped);
    yield* Deferred.await(started);
    host.cancel();
    const reasons = failureReasons(yield* Fiber.await(running));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]?._tag).toBe('Fail');
    if (reasons[0]?._tag === 'Fail') expect(reasons[0].error).toBeInstanceOf(UserCancellationError);
    expect(finalized).toHaveBeenCalledTimes(1);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('retains normal caller and cleanup failures once each', ({ expect }) =>
  Effect.gen(function* () {
    createHost();
    const first = new CallerFailure({ message: 'Body rejected' });
    const second = new CallerFailure({ message: 'Cleanup rejected' });
    const reasons = failureReasons(
      yield* withCancellableProgress('Working')(Effect.fail(first).pipe(Effect.onExit(() => Effect.fail(second)))).pipe(
        Effect.exit
      )
    );
    expect(reasons).toHaveLength(2);
    expect(reasons[0]).toMatchObject({ _tag: 'Fail', error: first });
    expect(reasons[1]).toMatchObject({ _tag: 'Fail', error: second });
  })
);

it.effect('preserves real fiber interruption and waits for its finalizers before closing progress', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const started = yield* Deferred.make<void>();
    const finalizing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const running = yield* withCancellableProgress('Working')(
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onExit(() => Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))))
      )
    ).pipe(Effect.forkScoped);
    yield* Effect.gen(function* () {
      yield* Deferred.await(started);
      yield* Fiber.interrupt(running).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(finalizing);
      expect(running.pollUnsafe()).toBeUndefined();
      expect(host.isClosed()).toBe(false);
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    const exit = yield* Fiber.await(running);
    expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
    expect(
      failureReasons(exit).some(reason => reason._tag === 'Fail' && reason.error instanceof UserCancellationError)
    ).toBe(false);
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('runs defecting cleanup before returning the cancellation race winner', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const started = yield* Deferred.make<void>();
    const defect = new Error('Cleanup defect');
    const finalized = vi.fn();
    const running = yield* withCancellableProgress('Working')(
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.ensuring(Effect.sync(finalized).pipe(Effect.andThen(Effect.die(defect))))
      )
    ).pipe(Effect.forkScoped);
    yield* Deferred.await(started);
    host.cancel();
    const reasons = failureReasons(yield* Fiber.await(running));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]?._tag).toBe('Fail');
    if (reasons[0]?._tag === 'Fail') expect(reasons[0].error).toBeInstanceOf(UserCancellationError);
    expect(finalized).toHaveBeenCalledTimes(1);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('closes progress after a synchronous caller defect', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const defect = new Error('Build threw');
    const reasons = failureReasons(
      yield* withCancellableProgressReporting('Working')<never, never, never>(() => {
        throw defect;
      }).pipe(Effect.exit)
    );
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ _tag: 'Die', defect });
    expect(host.isClosed()).toBe(true);
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
  })
);

it.effect('propagates native synchronous and asynchronous startup failures without running the build', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('Native progress failed');
    const build = vi.fn(() => Effect.succeed('unexpected'));
    for (const start of [
      () => {
        throw defect;
      },
      () => Promise.reject(defect)
    ]) {
      vi.mocked(vscode.window.withProgress).mockImplementation(start);
      const reasons = failureReasons(yield* withCancellableProgressReporting('Working')(build).pipe(Effect.exit));
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toMatchObject({ _tag: 'Die', defect });
    }
    expect(build).not.toHaveBeenCalled();
  })
);

it.effect('propagates a native closing failure through the native race', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const native = new Error('Native close failed');
    const caller = new CallerFailure({ message: 'Caller rejected' });
    vi.mocked(vscode.window.withProgress).mockImplementation(async (_options, task) => {
      await task(host.progress, host.token);
      throw native;
    });
    const reasons = failureReasons(yield* withCancellableProgress('Working')(Effect.fail(caller)).pipe(Effect.exit));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ _tag: 'Die', defect: native });
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
  })
);

it.effect('does not run a delayed native task after its caller has been interrupted', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const opened = Promise.withResolvers<void>();
    const startTask = Promise.withResolvers<void>();
    const taskClosed = Promise.withResolvers<void>();
    const build = vi.fn(() => Effect.succeed('unexpected'));
    vi.mocked(vscode.window.withProgress).mockImplementation(async (_options, task) => {
      opened.resolve();
      await startTask.promise;
      const result = await task(host.progress, host.token);
      taskClosed.resolve();
      return result;
    });
    const operation = yield* withCancellableProgressReporting('Working')(build).pipe(Effect.forkScoped);
    yield* Effect.promise(() => opened.promise).pipe(
      Effect.andThen(Fiber.interrupt(operation).pipe(Effect.forkChild({ startImmediately: true }))),
      Effect.ensuring(Effect.sync(startTask.resolve))
    );
    const exit = yield* Fiber.await(operation);
    yield* Effect.promise(() => taskClosed.promise);
    expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
    expect(build).not.toHaveBeenCalled();
    expect(host.listenerCount()).toBe(0);
  })
);

it.effect('interrupts started work and awaits cleanup when the native progress host later rejects', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const started = yield* Deferred.make<void>();
    const native = Promise.withResolvers<never>();
    const defect = new Error('Native host rejected after starting');
    const finalized = vi.fn();
    vi.mocked(vscode.window.withProgress).mockImplementation((_options, task) => {
      task(host.progress, host.token);
      return native.promise;
    });
    const running = yield* withCancellableProgress('Working')(
      Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(finalized)))
    ).pipe(Effect.forkScoped);
    yield* Deferred.await(started);
    native.reject(defect);
    const reasons = failureReasons(yield* Fiber.await(running));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ _tag: 'Die', defect });
    expect(finalized).toHaveBeenCalledTimes(1);
    expect(host.listenerDisposed).toHaveBeenCalledTimes(1);
  })
);

it.effect('closes the native task even when cancellation-listener disposal throws', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('Listener disposal failed');
    const host = createHost(() => {
      throw defect;
    });
    const reasons = failureReasons(
      yield* withCancellableProgress('Working')(Effect.succeed('value')).pipe(Effect.exit)
    );
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ _tag: 'Die', defect });
    expect(host.listenerCount()).toBe(0);
    expect(host.isClosed()).toBe(true);
  })
);

it.effect('waits for the native host completion after the caller program has finished', ({ expect }) =>
  Effect.gen(function* () {
    const host = createHost();
    const taskClosed = Promise.withResolvers<void>();
    const acknowledge = Promise.withResolvers<void>();
    vi.mocked(vscode.window.withProgress).mockImplementation(async (_options, task) => {
      const result = await task(host.progress, host.token);
      taskClosed.resolve();
      await acknowledge.promise;
      return result;
    });
    const running = yield* withProgress('Working')(Effect.succeed('value')).pipe(Effect.forkScoped);
    yield* Effect.promise(() => taskClosed.promise).pipe(
      Effect.tap(() => Effect.sync(() => expect(running.pollUnsafe()).toBeUndefined())),
      Effect.ensuring(Effect.sync(acknowledge.resolve))
    );
    expect(yield* Fiber.join(running)).toBe('value');
  })
);
