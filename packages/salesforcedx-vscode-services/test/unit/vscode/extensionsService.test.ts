/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as vscode from 'vscode';
import { ExtensionsService, ExtensionsServiceLayer } from '../../../src/vscode/extensionsService.js';

let installed: string[];
let changed: () => void;
const disposeListener = vi.fn();
beforeEach(() => {
  installed = ['salesforce.first'];
  Object.defineProperty(vscode.extensions, 'all', { configurable: true, get: () => installed.map(id => ({ id })) });
  vi.mocked(vscode.extensions.onDidChange).mockImplementation(listener => {
    changed = () => {
      listener(undefined);
    };
    return { dispose: disposeListener };
  });
});

it.effect('takes the native initial snapshot and publishes updates before the native callback returns', ({ expect }) =>
  Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const service = yield* ExtensionsService;
      expect([...(yield* service.get)]).toEqual(['salesforce.first']);
      expect(yield* service.isInstalled('salesforce.first')).toBe(true);
      const ready = yield* Deferred.make<void>();
      const collecting = yield* service.changes.pipe(
        Stream.tap(() => Deferred.succeed(ready, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkScoped
      );
      yield* Deferred.await(ready);
      installed = ['salesforce.second'];
      changed();
      expect([...(yield* service.get)]).toEqual(['salesforce.second']);
      expect((yield* Fiber.join(collecting)).map(ids => [...ids])).toEqual([
        ['salesforce.first'],
        ['salesforce.second']
      ]);
      expect(yield* service.isInstalled('salesforce.first')).toBe(false);
    }).pipe(Effect.provide(ExtensionsServiceLayer));
    expect(disposeListener).toHaveBeenCalledTimes(1);
  })
);

it.effect('replays only the current snapshot to late subscribers', ({ expect }) =>
  Effect.gen(function* () {
    const service = yield* ExtensionsService;
    installed = ['latest'];
    changed();
    const latest = yield* service.get;
    const samples = yield* service.changes.pipe(Stream.take(1), Stream.runCollect);
    expect(samples).toHaveLength(1);
    expect(samples[0]).toBe(latest);
  }).pipe(Effect.provide(ExtensionsServiceLayer))
);

it.effect('captures changes made while installing the native listener', ({ expect }) =>
  Effect.gen(function* () {
    vi.mocked(vscode.extensions.onDidChange).mockImplementationOnce(() => {
      installed = ['installed-during-registration'];
      return { dispose: disposeListener };
    });
    const service = Context.get(yield* Layer.build(ExtensionsServiceLayer), ExtensionsService);
    expect([...(yield* service.get)]).toEqual(['installed-during-registration']);
  })
);

it.effect('closes streams and ignores late host callbacks after disposal', ({ expect }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(ExtensionsServiceLayer, scope), ExtensionsService);
    const ready = yield* Deferred.make<void>();
    const collecting = yield* service.changes.pipe(
      Stream.tap(() => Deferred.succeed(ready, undefined)),
      Stream.runDrain,
      Effect.forkScoped
    );
    yield* Deferred.await(ready);
    yield* Scope.close(scope, Exit.void);
    expect(Exit.isSuccess(yield* Fiber.await(collecting))).toBe(true);

    const snapshotReads = vi.spyOn(vscode.extensions, 'all', 'get');
    snapshotReads.mockClear();
    try {
      expect(() => {
        installed = ['late'];
        changed();
      }).not.toThrow();
      expect(snapshotReads).not.toHaveBeenCalled();
    } finally {
      snapshotReads.mockRestore();
    }
    expect(disposeListener).toHaveBeenCalledTimes(1);
  })
);

it.effect('shares one snapshot/listener with multiple owners using the same memo map', ({ expect }) =>
  Effect.gen(function* () {
    const memoMap = yield* Layer.makeMemoMap;
    const firstScope = yield* Scope.fork(yield* Effect.scope);
    const secondScope = yield* Scope.fork(yield* Effect.scope);
    const first = Context.get(
      yield* Layer.buildWithMemoMap(ExtensionsServiceLayer, memoMap, firstScope),
      ExtensionsService
    );
    const second = Context.get(
      yield* Layer.buildWithMemoMap(ExtensionsServiceLayer, memoMap, secondScope),
      ExtensionsService
    );
    expect(first).toBe(second);
    expect(vscode.extensions.onDidChange).toHaveBeenCalledTimes(1);
    yield* Scope.close(firstScope, Exit.void);
    expect(disposeListener).not.toHaveBeenCalled();
    installed = ['still active'];
    changed();
    expect([...(yield* second.get)]).toEqual(['still active']);
    yield* Scope.close(secondScope, Exit.void);
    expect(disposeListener).toHaveBeenCalledTimes(1);
  })
);

it.effect('retains native listener-disposal defects without leaving subscribers running', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('listener cleanup failed');
    disposeListener.mockImplementationOnce(() => {
      throw defect;
    });
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(ExtensionsServiceLayer, scope), ExtensionsService);
    const ready = yield* Deferred.make<void>();
    const stream = yield* service.changes.pipe(
      Stream.tap(() => Deferred.succeed(ready, undefined)),
      Stream.runDrain,
      Effect.forkScoped
    );
    yield* Deferred.await(ready);
    const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    expect(Exit.isSuccess(yield* Fiber.await(stream))).toBe(true);
  })
);
