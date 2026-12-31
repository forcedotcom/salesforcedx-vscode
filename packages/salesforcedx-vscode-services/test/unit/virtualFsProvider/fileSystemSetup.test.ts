/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { fs, resetFs, setFs } from '@salesforce/core/fs';
import { ChannelService, MetadataRegistryService, GetRegistryAccessError } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import { createFsFromVolume, Volume } from 'memfs';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { MetadataRegistryServiceLayer } from '../../../src/core/metadataRegistryService';
import { SettingsServiceLayer } from '../../../src/vscode/settingsService';
import { WorkspaceServiceLayer } from '../../../src/vscode/workspaceService';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider';
import { isServicesRuntimeReady } from '../../../src/servicesRuntime';
import { WebFileSystemProviderLayer } from '../../../src/virtualFsProvider/fileSystemSetup';
import { fsProviderRef } from '../../../src/virtualFsProvider/fsProviderRef';
import { IndexedDBStorageService } from '../../../src/virtualFsProvider/indexedDbStorage';
import { VirtualFsProviderError } from '../../../src/virtualFsProvider/virtualFsProviderError';
import type * as MemfsWatcher from '../../../src/virtualFsProvider/memfsWatcher';
import { setImmediate } from 'node:timers/promises';
import assert from 'node:assert/strict';
import * as projectInit from '../../../src/virtualFsProvider/projectInit';

const events: string[] = [];
let folders: readonly vscode.WorkspaceFolder[] | undefined;
let protectedOrg = false;
const loadState = vi.fn<IndexedDBStorageService['Service']['loadState']>();
vi.mock('../../../src/virtualFsProvider/memfsWatcher', async importOriginal => ({
  ...(await importOriginal<typeof MemfsWatcher>()),
  startWatch: () =>
    Effect.sync(() => {
      events.push('watch');
    }).pipe(
      Effect.andThen(
        Effect.addFinalizer(() =>
          Effect.sync(() => {
            events.push('stop-watch');
          })
        )
      )
    )
}));

beforeEach(() => {
  events.length = 0;
  folders = undefined;
  protectedOrg = false;
  setFs(
    createFsFromVolume(
      Volume.fromJSON({
        '/dx-project': null,
        '/host-project/sfdx-project.json': '{"packageDirectories":[{"path":"force-app"}]}',
        '/host-project/Existing.cls': 'public class Existing {}'
      })
    ) as unknown as typeof fs
  );
  Object.defineProperty(vscode.workspace, 'workspaceFolders', { configurable: true, get: () => folders });
  vi.mocked(vscode.workspace.registerFileSystemProvider).mockImplementation(() => {
    events.push('register');
    return {
      dispose: () => {
        events.push('unregister');
      }
    };
  });
  vi.mocked(vscode.workspace.updateWorkspaceFolders).mockImplementation((_start, _deleteCount, ...next) => {
    events.push('folder');
    folders = next.map(({ uri }, index) => ({ uri, index, name: 'project' }));
    return true;
  });
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    get: (key: string) => (key === 'protectedOrg' ? protectedOrg : undefined)
  } as vscode.WorkspaceConfiguration);
  loadState.mockImplementation(() =>
    Effect.sync(() => {
      events.push('load');
      return [];
    })
  );
});
afterEach(() => {
  resetFs();
  vi.restoreAllMocks();
});

const makeLayer = (getRegistryAccess?: MetadataRegistryService['Service']['getRegistryAccess']) => {
  const registry = (
    getRegistryAccess ? Layer.mock(MetadataRegistryService, { getRegistryAccess }) : MetadataRegistryServiceLayer
  ).pipe(Layer.provideMerge(WorkspaceServiceLayer));
  return WebFileSystemProviderLayer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        registry,
        SettingsServiceLayer,
        Layer.mock(ChannelService, {}),
        Layer.mock(IndexedDBStorageService, { loadState })
      )
    )
  );
};
describe.each([false, true])('existing workspace: %s', existing => {
  it.effect('loads before registration and preserves existing workspace selection', ({ expect }) =>
    Effect.gen(function* () {
      if (existing) folders = [{ uri: URI.parse('memfs:/host-project'), name: 'host-project', index: 0 }];
      yield* Effect.gen(function* () {
        const provider = Context.get(yield* Layer.build(makeLayer()), WebFileSystemProvider);
        expect(provider.get()).toBe(fsProviderRef.current);
        expect(events).toEqual(existing ? ['load', 'register', 'watch'] : ['load', 'register', 'folder', 'watch']);
        expect(vscode.workspace.updateWorkspaceFolders).toHaveBeenCalledTimes(existing ? 0 : 1);
        expect(folders?.[0]?.uri.toString()).toBe(existing ? 'memfs:/host-project' : 'memfs:/dx-project');
        expect(isServicesRuntimeReady()).toBe(false);
      }).pipe(Effect.scoped);
      expect(events.slice(-2)).toEqual(['stop-watch', 'unregister']);
      expect(fsProviderRef.current).toBeUndefined();
    })
  );
});

it.effect(
  'enforces protected Apex through the exact registry acquired by bootstrap before runtime publication',
  ({ expect }) =>
    Effect.gen(function* () {
      folders = [{ uri: URI.parse('memfs:/host-project'), name: 'host-project', index: 0 }];
      protectedOrg = true;
      const services = yield* Layer.build(makeLayer());
      const registry = yield* Context.get(services, MetadataRegistryService).getRegistryAccess();
      expect(fsProviderRef.current?.readOnly?.registry).toBe(registry);
      expect(isServicesRuntimeReady()).toBe(false);
      const stat = yield* Effect.promise(async () =>
        fsProviderRef.current?.stat(URI.parse('memfs:/host-project/Existing.cls'))
      );
      expect(stat?.permissions).toBe(vscode.FilePermission.Readonly);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('setContext', 'sf:protectedOrg', true);
    })
);

it.effect('does not register a provider or watcher when persistence load fails', ({ expect }) =>
  Effect.gen(function* () {
    loadState.mockReturnValue(Effect.fail(new VirtualFsProviderError({ message: 'load failed' })));
    expect((yield* Layer.build(makeLayer()).pipe(Effect.scoped, Effect.exit))._tag).toBe('Failure');
    expect(vscode.workspace.registerFileSystemProvider).not.toHaveBeenCalled();
    expect(events).not.toContain('watch');
    expect(fsProviderRef.current).toBeUndefined();
  })
);

it.effect('holds registered host writes until protection resolves, then rejects protected Apex writes', ({ expect }) =>
  Effect.gen(function* () {
    folders = [{ uri: URI.parse('memfs:/host-project'), name: 'host-project', index: 0 }];
    protectedOrg = true;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.mocked(vscode.commands.executeCommand).mockImplementationOnce(() => {
      entered.resolve();
      return release.promise;
    });
    const scope = yield* Scope.fork(yield* Effect.scope);
    const initializing = yield* Layer.buildWithScope(makeLayer(), scope).pipe(Effect.forkScoped);
    yield* Effect.promise(() => entered.promise);
    const provider = vi.mocked(vscode.workspace.registerFileSystemProvider).mock.calls[0]?.[1];
    assert(provider);
    let completed = false;
    const writing = Promise.resolve(
      provider.writeFile(URI.parse('memfs:/host-project/Existing.cls'), new TextEncoder().encode('replaced'), {
        create: false,
        overwrite: true
      })
    ).then(
      () => {
        completed = true;
        return undefined;
      },
      (error: unknown) => {
        completed = true;
        return error;
      }
    );
    yield* Effect.promise(() => setImmediate());
    expect(completed).toBe(false);
    expect(String(fs.readFileSync('/host-project/Existing.cls'))).toBe('public class Existing {}');
    release.resolve();
    yield* Fiber.join(initializing);
    expect(yield* Effect.promise(() => writing)).toMatchObject({ code: 'NoPermissions' });
    yield* Scope.close(scope, Exit.void);
    yield* Effect.promise(() =>
      expect(
        Promise.resolve(
          provider.writeFile(URI.parse('memfs:/host-project/plain.txt'), new Uint8Array(), {
            create: true,
            overwrite: true
          })
        )
      ).rejects.toMatchObject({ code: 'Unavailable' })
    );
  })
);

it.effect(
  'unregisters the provider, stops persistence and rejects queued host writes after protection lookup fails',
  ({ expect }) =>
    Effect.gen(function* () {
      folders = [{ uri: URI.parse('memfs:/host-project'), name: 'host-project', index: 0 }];
      protectedOrg = true;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const layer = makeLayer(() =>
        Effect.promise(() => {
          entered.resolve();
          return release.promise;
        }).pipe(
          Effect.andThen(
            new GetRegistryAccessError({ message: 'registry failed', cause: new Error('registry failed') })
          )
        )
      );
      const initializing = yield* Layer.build(layer).pipe(Effect.scoped, Effect.forkScoped);
      yield* Effect.promise(() => entered.promise);
      const provider = vi.mocked(vscode.workspace.registerFileSystemProvider).mock.calls[0]?.[1];
      assert(provider);
      const writing = Promise.resolve(
        provider.writeFile(URI.parse('memfs:/host-project/Existing.cls'), new Uint8Array(), {
          create: false,
          overwrite: true
        })
      ).then(
        () => undefined,
        (error: unknown) => error
      );
      release.resolve();
      expect((yield* Fiber.await(initializing))._tag).toBe('Failure');
      expect(yield* Effect.promise(() => writing)).toMatchObject({ code: 'Unavailable' });
      expect(events.slice(-2)).toEqual(['stop-watch', 'unregister']);
      expect(fsProviderRef.current).toBeUndefined();
    })
);

it.effect(
  'cleans up registration, persistence and provider reference when cancelled while waiting for workspace folders',
  ({ expect }) =>
    Effect.gen(function* () {
      vi.mocked(vscode.workspace.updateWorkspaceFolders).mockReturnValue(true);
      const initialized = Promise.withResolvers<void>();
      const originalProjectFiles = projectInit.projectFiles;
      vi.spyOn(projectInit, 'projectFiles').mockImplementationOnce(provider =>
        originalProjectFiles(provider).pipe(Effect.tap(() => Effect.sync(() => initialized.resolve())))
      );
      const starting = yield* Layer.build(makeLayer()).pipe(Effect.scoped, Effect.forkScoped);
      yield* Effect.promise(() => initialized.promise);
      yield* Effect.promise(() => setImmediate());
      expect(folders).toBeUndefined();
      expect(events).toContain('register');
      expect(events).toContain('watch');
      yield* Fiber.interrupt(starting);
      const exit = yield* Fiber.await(starting);
      expect(exit._tag).toBe('Failure');
      if (exit._tag === 'Failure') expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
      expect(events.slice(-2)).toEqual(['stop-watch', 'unregister']);
      expect(fsProviderRef.current).toBeUndefined();
    }).pipe(TestClock.withLive)
);
