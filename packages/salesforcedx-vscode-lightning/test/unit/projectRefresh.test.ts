/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, type SalesforceVSCodeServicesApi } from '@salesforce/effect-ext-utils';
import * as Chunk from 'effect/Chunk';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ProjectService } from 'salesforcedx-vscode-services/src/core/projectService';
import { ChannelService } from 'salesforcedx-vscode-services/src/vscode/channelService';
import { FileChangePubSub } from 'salesforcedx-vscode-services/src/vscode/fileChangePubSub';
import { FsService, FsServiceError } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { workspace } from 'vscode';
import { URI } from 'vscode-uri';
import { createAuraProjectRefresh } from '../../src/projectRefresh';
import { discoverAuraProjects, writeAuraProjectConfiguration } from '../../src/projectSetup';
import { configureAuraPlugin } from '../../src/typescriptPlugin';
import { runTest } from '../runTest';

vi.mock('../../src/projectSetup', () => ({ discoverAuraProjects: vi.fn(), writeAuraProjectConfiguration: vi.fn() }));
vi.mock('../../src/typescriptPlugin', () => {
  const configurePlugin = vi.fn();
  return {
    configureAuraPlugin: configurePlugin,
    createAuraPluginConfiguration: (_extensionUri: URI, webHost: boolean) =>
      Effect.succeed((roots: readonly URI[]) => configurePlugin(roots, webHost))
  };
});

const snapshot = (name: string) => {
  const root = URI.parse(`memfs://org/${name}/aura`);
  return Object.freeze({
    auraNamespaceRootUris: Object.freeze([root]),
    auraNamespaceRoots: Object.freeze([Object.freeze({ uri: root.toString(), namespace: 'c' })]),
    workspaceType: 'SFDX' as const
  });
};
const appendToChannel = vi.fn(() => Effect.void);
const api = { services: { ProjectService, ChannelService, FsService } } as unknown as SalesforceVSCodeServicesApi;
const services = Layer.mergeAll(
  FileChangePubSub.Default,
  Layer.succeed(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
  Layer.succeed(ChannelService, new ChannelService({ appendToChannel } as unknown as ChannelService)),
  Layer.succeed(ProjectService, new ProjectService({} as ProjectService)),
  Layer.succeed(FsService, new FsService({} as FsService))
);

const createRefresh = Effect.fn('test.createAuraProjectRefresh')(function* () {
  const context = yield* Layer.build(services);
  const { projects, refresh } = yield* createAuraProjectRefresh(URI.file('/extension'), false).pipe(
    Effect.provide(context)
  );
  return { projects, refresh: refresh.pipe(Effect.provide(context)) };
});

describe('serialized Aura project refresh', () => {
  beforeEach(() => {
    vi.mocked(discoverAuraProjects).mockReturnValue(Effect.succeed(snapshot('initial')));
    vi.mocked(configureAuraPlugin).mockReturnValue(Effect.void);
    vi.mocked(writeAuraProjectConfiguration).mockReturnValue(Effect.void);
  });

  it.each([false, true])(
    'serializes slow discovery with newer workspace folders (interrupt first=$interrupt)',
    interrupt =>
      runTest(
        Effect.gen(function* () {
          const { projects, refresh } = yield* createRefresh();
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          Object.defineProperty(workspace, 'workspaceFolders', { value: [{ name: 'old' }], configurable: true });
          vi.mocked(discoverAuraProjects)
            .mockReturnValueOnce(
              Effect.gen(function* () {
                const name = workspace.workspaceFolders![0].name;
                yield* Deferred.succeed(started, undefined);
                yield* Deferred.await(release);
                return snapshot(name);
              })
            )
            .mockImplementation(() => Effect.sync(() => snapshot(workspace.workspaceFolders![0].name)));
          const first = yield* Effect.forkScoped(refresh);
          yield* Deferred.await(started);
          Object.defineProperty(workspace, 'workspaceFolders', { value: [{ name: 'latest' }], configurable: true });
          const second = yield* Effect.forkScoped(refresh);
          yield* Effect.yieldNow();
          expect(discoverAuraProjects).toHaveBeenCalledTimes(2);
          if (interrupt) yield* Fiber.interrupt(first);
          else {
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(first);
          }
          yield* Fiber.join(second);
          expect(yield* SubscriptionRef.get(projects)).toEqual(snapshot('latest'));
          expect(configureAuraPlugin).toHaveBeenLastCalledWith(snapshot('latest').auraNamespaceRootUris, false);
          expect(writeAuraProjectConfiguration).toHaveBeenLastCalledWith(URI.file('/extension'), snapshot('latest'));
          expect(Object.isFrozen(yield* SubscriptionRef.get(projects))).toBe(true);
        })
      )
  );

  it('publishes markup roots despite rejected TypeScript configuration and failed project writes', () =>
    runTest(
      Effect.gen(function* () {
        const { projects, refresh } = yield* createRefresh();
        const subscribed = yield* Deferred.make<void>();
        const notifications = yield* projects.changes.pipe(
          Stream.tap(() => Deferred.succeed(subscribed, undefined)),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkScoped
        );
        yield* Deferred.await(subscribed);
        vi.mocked(discoverAuraProjects).mockReturnValue(Effect.succeed(snapshot('latest')));
        vi.mocked(configureAuraPlugin).mockReturnValue(
          Effect.tryPromise(() => Promise.reject('TypeScript unavailable'))
        );
        vi.mocked(writeAuraProjectConfiguration).mockReturnValue(
          Effect.fail(
            new FsServiceError({
              message: 'read-only project',
              cause: new Error('denied'),
              function: 'safeWriteFile',
              filePath: '/project/aura/jsconfig.json'
            })
          )
        );
        yield* refresh;
        expect(Chunk.toReadonlyArray(yield* Fiber.join(notifications)).at(-1)).toEqual(snapshot('latest'));
        expect(yield* SubscriptionRef.get(projects)).toEqual(snapshot('latest'));
        expect(appendToChannel).toHaveBeenCalledWith(expect.stringContaining('TypeScript plugin configuration failed'));
        expect(appendToChannel).toHaveBeenCalledWith(expect.stringContaining('project files could not be written'));
      })
    ));

  it('keeps both consumers at their previous roots after discovery fails', () =>
    runTest(
      Effect.gen(function* () {
        const { projects, refresh } = yield* createRefresh();
        vi.mocked(discoverAuraProjects).mockReturnValue(
          Effect.fail(
            new FsServiceError({
              message: 'cannot read project metadata',
              cause: new Error('denied'),
              function: 'readFile',
              filePath: '/project/sfdx-project.json'
            })
          )
        );
        yield* refresh;
        expect(yield* SubscriptionRef.get(projects)).toEqual(snapshot('initial'));
        expect(configureAuraPlugin).toHaveBeenCalledTimes(1);
        expect(writeAuraProjectConfiguration).toHaveBeenCalledTimes(1);
        expect(appendToChannel).toHaveBeenCalledWith(expect.stringContaining('retaining previous roots'));
      })
    ));
});
