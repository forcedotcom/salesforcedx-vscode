/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import coreFs from '@salesforce/core/fs';
import { HostFileWatcher } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import { mkdtemp, rm } from 'node:fs/promises';
import type * as NodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostFileSystem } from '../../../src/core/hostFileSystem.js';
import { HostFileWatcherLayer } from '../../../src/core/hostFileWatcher.js';

afterEach(() => vi.unstubAllEnvs());

describe.each(['node', 'memfs'])('%s backend', backend => {
  it.effect('observes files and closes the real backend watcher once', ({ expect }) =>
    Effect.gen(function* () {
      vi.stubEnv('FORCE_MEMFS', backend === 'memfs' ? 'true' : 'false');
      vi.stubEnv('ESBUILD_PLATFORM', backend === 'memfs' ? 'web' : 'node');
      const fileSystem = coreFs.getVirtualFs();
      const close = vi.fn();
      yield* Effect.gen(function* () {
        const directory =
          backend === 'node'
            ? yield* Effect.acquireRelease(
                Effect.promise(() => mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'sf-v4-watch-'))),
                path => Effect.promise(() => rm(path, { recursive: true, force: true }))
              )
            : '/sf-v4-watch';
        yield* Effect.promise(() => fileSystem.promises.mkdir(directory, { recursive: true }));
        const filePath = backend === 'node' ? join(directory, 'config.json') : `${directory}/config.json`;
        yield* Effect.promise(() => fileSystem.promises.writeFile(filePath, '{}'));
        const started = Promise.withResolvers<void>();
        const handles: NodeFs.FSWatcher[] = [];
        const watchFile = fileSystem.watch as typeof NodeFs.watch;
        const watch = vi.fn((path: NodeFs.PathLike, listener: NodeFs.WatchListener<string>) => {
          const handle = watchFile(path, listener);
          const originalClose = handle.close.bind(handle);
          vi.spyOn(handle, 'close').mockImplementation(() => {
            close();
            return originalClose();
          });
          handles.push(handle);
          started.resolve();
          return handle;
        });
        const layer = HostFileWatcherLayer.pipe(
          Layer.provide(Layer.succeed(HostFileSystem, { get: () => ({ watch }) }))
        );
        const service = Context.get(yield* Layer.build(layer), HostFileWatcher);
        const changes = yield* service
          .watch(filePath)
          .pipe(Stream.take(1), Stream.runCollect, Effect.timeout(Duration.seconds(4)), Effect.forkScoped);
        yield* Effect.promise(() => started.promise);
        yield* Effect.promise(() => fileSystem.promises.writeFile(filePath, '{"changed":true}'));
        const result = yield* Fiber.join(changes);
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({ type: 'change', uri: { scheme: backend === 'memfs' ? 'memfs' : 'file' } });
        expect(watch).toHaveBeenCalledTimes(1);
        expect(handles).toHaveLength(1);
      }).pipe(Effect.scoped);
      expect(close).toHaveBeenCalledTimes(1);
    }).pipe(TestClock.withLive)
  );
});

it.effect('does not retry a non-ENOENT host error', ({ expect }) =>
  Effect.gen(function* () {
    const error = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const watch = vi.fn(() => {
      throw error;
    });
    const layer = HostFileWatcherLayer.pipe(
      Layer.provide(Layer.succeed(HostFileSystem, { get: () => ({ ...coreFs.fs, watch }) }))
    );
    const service = Context.get(yield* Layer.build(layer), HostFileWatcher);
    expect(yield* service.watch('/denied').pipe(Stream.runDrain, Effect.flip)).toMatchObject({
      _tag: 'HostFileWatchError',
      path: '/denied',
      code: 'EACCES',
      message: 'permission denied'
    });
    expect(watch).toHaveBeenCalledTimes(1);
  }).pipe(TestClock.withLive)
);

it.effect('uses a backend installed after layer acquisition instead of a stale SDK filesystem snapshot', ({ expect }) =>
  Effect.gen(function* () {
    const previous = coreFs.fs;
    vi.stubEnv('FORCE_MEMFS', 'true');
    vi.stubEnv('ESBUILD_PLATFORM', 'web');
    const replacement = coreFs.getVirtualFs();
    yield* Effect.promise(() => replacement.promises.mkdir('/replacement', { recursive: true }));
    yield* Effect.promise(() => replacement.promises.writeFile('/replacement/config.json', '{}'));
    const started = Promise.withResolvers<void>();
    const watchFile = replacement.watch as typeof NodeFs.watch;
    const watch = vi.fn((path: NodeFs.PathLike, listener: NodeFs.WatchListener<string>) => {
      const watcher = watchFile(path, listener);
      started.resolve();
      return watcher;
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => coreFs.setFs(previous)));
    const service = Context.get(yield* Layer.build(HostFileWatcherLayer), HostFileWatcher);
    coreFs.setFs({ ...replacement, watch });
    const changes = yield* service
      .watch('/replacement/config.json')
      .pipe(Stream.take(1), Stream.runCollect, Effect.timeout(Duration.seconds(4)), Effect.forkScoped);
    yield* Effect.promise(() => started.promise);
    yield* Effect.promise(() => replacement.promises.writeFile('/replacement/config.json', '{"changed":true}'));
    expect(yield* Fiber.join(changes)).toMatchObject([{ type: 'change', uri: { scheme: 'memfs' } }]);
    expect(watch).toHaveBeenCalledTimes(1);
  }).pipe(TestClock.withLive)
);

it.effect('retries ENOENT after exactly the existing 250ms backoff', ({ expect }) =>
  Effect.gen(function* () {
    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    const handle = { close: vi.fn(), on: vi.fn() };
    handle.on.mockReturnValue(handle);
    type Watch = ReturnType<(typeof HostFileSystem)['Service']['get']>['watch'];
    const watch = vi
      .fn<Watch>()
      .mockImplementationOnce(() => {
        throw missing;
      })
      .mockReturnValue(handle as unknown as NodeFs.FSWatcher);
    const layer = HostFileWatcherLayer.pipe(Layer.provide(Layer.succeed(HostFileSystem, { get: () => ({ watch }) })));
    yield* Effect.gen(function* () {
      const service = Context.get(yield* Layer.build(layer), HostFileWatcher);
      yield* service.watch('/later').pipe(Stream.runDrain, Effect.forkScoped);
      yield* TestClock.adjust(Duration.millis(249));
      expect(watch).toHaveBeenCalledTimes(1);
      yield* TestClock.adjust(Duration.millis(1));
      expect(watch).toHaveBeenCalledTimes(2);
    }).pipe(Effect.scoped);
    expect(handle.close).toHaveBeenCalledTimes(1);
  })
);
