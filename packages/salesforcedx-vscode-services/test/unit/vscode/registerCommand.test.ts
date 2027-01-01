/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import {
  ErrorHandlerService,
  ExtensionContextServiceLayer,
  UserCancellationError
} from '@salesforce/vscode-services/v2';
import type * as Cause from 'effect/Cause';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as vscode from 'vscode';
import { registerCommandWithRuntime } from '../../../src/vscode/registerCommand.js';

const callbacks = new Map<string, Parameters<typeof vscode.commands.registerCommand>[1]>();
const disposed: string[] = [];
const makeCaller = Effect.fnUntraced(function* () {
  // Plain native-host data only; no Effect values are asserted or substituted.
  const context = {
    extension: { packageJSON: { displayName: 'Caller extension' } },
    subscriptions: []
  } as unknown as vscode.ExtensionContext;
  const handled: Cause.Cause<unknown>[] = [];
  const layer = Layer.mergeAll(
    ExtensionContextServiceLayer(context),
    Layer.mock(ErrorHandlerService, {
      handleCause: cause =>
        Effect.sync(() => {
          handled.push(cause);
        })
    })
  );
  // The native command callback runs on the supplied runtime, which owns its in-flight work.
  const runtime = yield* Effect.acquireRelease(
    Effect.sync(() => ManagedRuntime.make(layer)),
    value => value.disposeEffect
  );
  const services = yield* runtime.contextEffect;
  return { runtime, handled, context, register: registerCommandWithRuntime(runtime), services };
});
const invoke = (id: string, ...args: readonly unknown[]) => {
  const callback = callbacks.get(id);
  if (!callback) throw new Error(`Command not registered: ${id}`);
  const result: unknown = callback(...args);
  if (!Fiber.isFiber(result)) throw new Error('Command handler did not return its managed fiber');
  return result;
};

beforeEach(() => {
  callbacks.clear();
  disposed.length = 0;
  vi.mocked(vscode.commands.registerCommand).mockImplementation((id, callback) => {
    callbacks.set(id, callback);
    return {
      dispose: () => {
        callbacks.delete(id);
        disposed.push(id);
      }
    };
  });
});

it.effect('keeps argument tuples and command tracing on the supplied runtime', ({ expect }) =>
  Effect.gen(function* () {
    const caller = yield* makeCaller();
    yield* caller
      .register('fixture.command', (name: string, count: number) =>
        Effect.currentSpan.pipe(
          Effect.map(span => ({
            name,
            count,
            span: span.name,
            command: span.attributes.get('command'),
            argCount: span.attributes.get('argCount')
          }))
        )
      )
      .pipe(Effect.provideContext(caller.services));
    expect(yield* Fiber.join(invoke('fixture.command', 'value', 2))).toEqual({
      name: 'value',
      count: 2,
      span: 'fixture.command',
      command: 'fixture.command',
      argCount: 2
    });
  })
);

it.effect(
  'swallows user cancellation but passes typed errors and synchronous defects to the same error handler',
  ({ expect }) =>
    Effect.gen(function* () {
      const caller = yield* makeCaller();
      const rejected = { _tag: 'CallerFailure', message: 'Rejected' } as const;
      const defect = new Error('Thrown command defect');
      yield* Effect.all(
        [
          caller.register('fixture.cancel', () => Effect.fail(new UserCancellationError({ message: 'Cancelled' }))),
          caller.register('fixture.fail', () => Effect.fail(rejected)),
          caller.register('fixture.throw', () => {
            throw defect;
          })
        ],
        { discard: true }
      ).pipe(Effect.provideContext(caller.services));
      yield* Fiber.join(invoke('fixture.cancel'));
      expect(caller.handled).toHaveLength(0);
      yield* Fiber.join(invoke('fixture.fail'));
      yield* Fiber.join(invoke('fixture.throw'));
      expect(caller.handled).toHaveLength(2);
      expect(caller.handled[0]?.reasons).toContainEqual(expect.objectContaining({ _tag: 'Fail', error: rejected }));
      expect(caller.handled[1]?.reasons).toContainEqual(expect.objectContaining({ _tag: 'Die', defect }));
    })
);

it.effect('unregisters scoped commands exactly once without handing cleanup to VS Code subscriptions', ({ expect }) =>
  Effect.gen(function* () {
    const caller = yield* makeCaller();
    yield* caller.register('fixture.scope', () => Effect.void).pipe(Effect.provideContext(caller.services));
    expect(callbacks.has('fixture.scope')).toBe(true);
    expect(caller.context.subscriptions).toHaveLength(0);
    yield* caller.runtime.disposeEffect;
    yield* caller.runtime.disposeEffect;
    expect(callbacks.has('fixture.scope')).toBe(false);
    expect(disposed).toEqual(['fixture.scope']);
  })
);

it.effect('awaits in-flight command finalizers before releasing command registrations', ({ expect }) =>
  Effect.gen(function* () {
    const caller = yield* makeCaller();
    const started = yield* Deferred.make<void>();
    const finalizing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* caller
      .register('fixture.running', () =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))))
        )
      )
      .pipe(Effect.provideContext(caller.services));
    const fiber = invoke('fixture.running');
    const disposingRuntime = yield* Effect.gen(function* () {
      yield* Deferred.await(started);
      const closing = yield* caller.runtime.disposeEffect.pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(finalizing);
      expect(closing.pollUnsafe()).toBeUndefined();
      expect(disposed).toEqual([]);
      return closing;
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    yield* Fiber.join(disposingRuntime);
    expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true);
    expect(disposed).toEqual(['fixture.running']);
  })
);
