/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  buildAllServicesLayer,
  ExtensionProviderService,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/effect-ext-utils';
import type * as ExtensionUtils from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { FileChangePubSub, FsServiceError, ChannelService, SettingsService } from '@salesforce/vscode-services/v2';
import { FileChangePubSubLayer } from 'salesforcedx-vscode-services/src/vscode/changePubSubs';
import { type ExtensionContext, workspace } from 'vscode';
import { URI } from 'vscode-uri';
import { activate, deactivate } from '../../src';
import { discoverAuraProjects, writeAuraProjectConfiguration } from '../../src/projectSetup';
import { getRuntime } from '../../src/services/extensionProvider';
import { configureAuraPlugin } from '../../src/typescriptPlugin';
import { runTest } from '../runTest';

vi.mock('@salesforce/effect-ext-utils', importOriginal =>
  importOriginal<typeof ExtensionUtils>().then(original => ({ ...original, buildAllServicesLayer: vi.fn() }))
);
vi.mock('../../src/projectSetup', () => ({ discoverAuraProjects: vi.fn(), writeAuraProjectConfiguration: vi.fn() }));
vi.mock('../../src/typescriptPlugin', () => {
  const configurePlugin = vi.fn();
  return {
    configureAuraPlugin: configurePlugin,
    createAuraPluginConfiguration: (_extensionUri: URI, webHost: boolean) =>
      Effect.succeed((roots: readonly URI[]) => configurePlugin(roots, webHost))
  };
});

describe('Aura activation failure resource ownership', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(
    [
      { platform: 'node', crossOriginIsolated: true, cleanupFails: false },
      { platform: 'web', crossOriginIsolated: false, cleanupFails: false },
      { platform: 'web', crossOriginIsolated: true, cleanupFails: false },
      { platform: 'node', crossOriginIsolated: true, cleanupFails: true }
    ].flatMap(testCase => [false, true].map(writeFails => ({ ...testCase, writeFails })))
  )(
    'cleans up failed activation and permits retry on $platform (COI=$crossOriginIsolated, cleanupFails=$cleanupFails, writeFails=$writeFails)',
    ({ platform, crossOriginIsolated, cleanupFails, writeFails }) =>
      runTest(
        Effect.gen(function* () {
          vi.stubEnv('ESBUILD_PLATFORM', platform);
          vi.stubGlobal('crossOriginIsolated', crossOriginIsolated);
          const commandDisposed = vi.fn();
          const cleanupDefect = new Error('command cleanup failed');
          if (cleanupFails) {
            commandDisposed.mockImplementationOnce(() => {
              throw cleanupDefect;
            });
          }
          const subscriptionDisposed = vi.fn();
          const sdkDisposed = vi.fn();
          const appendToChannel = vi.fn(() => Effect.void);
          const failWorkspaceType = vi.fn(() => 'UNKNOWN' as const);
          const failure = new Error('activation failed after subscriptions were registered');
          failWorkspaceType.mockImplementationOnce(() => {
            throw failure;
          });
          const registerCommandWithRuntime = vi.fn(
            (_runtime: ReturnType<typeof getRuntime>) => () =>
              Effect.acquireRelease(Effect.void, () => Effect.sync(commandDisposed))
          );
          const api = {
            v2: {
              services: {
                FileChangePubSub,
                ChannelService,
                SettingsService,
                registerCommandWithRuntime
              }
            }
          } as unknown as SalesforceVSCodeServicesApiV2;
          const layer = Layer.mergeAll(
            FileChangePubSubLayer,
            Layer.succeed(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
            Layer.succeed(ChannelService, { appendToChannel } as unknown as ChannelService['Service']),
            Layer.succeed(SettingsService, {
              getValueOrElse: () => Effect.succeed('autodetect')
            } as unknown as SettingsService['Service']),
            Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(sdkDisposed)))
          );
          vi.mocked(buildAllServicesLayer).mockReturnValue(
            layer as unknown as ReturnType<typeof buildAllServicesLayer>
          );
          vi.mocked(writeAuraProjectConfiguration).mockReturnValue(
            writeFails
              ? Effect.fail(
                  new FsServiceError({
                    message: 'read-only project',
                    cause: new Error('read-only project'),
                    function: 'safeWriteFile',
                    filePath: '/project/aura/jsconfig.json'
                  })
                )
              : Effect.void
          );
          vi.mocked(discoverAuraProjects).mockReturnValue(
            Effect.succeed({
              workspaceFolderUris: [],
              packageDirectoryUris: [],
              auraBundleUris: [],
              auraNamespaceRootUris: [],
              auraNamespaceRoots: [],
              get workspaceType() {
                return failWorkspaceType();
              }
            })
          );
          vi.mocked(configureAuraPlugin).mockReturnValue(Effect.void);
          Object.defineProperty(workspace, 'onDidChangeWorkspaceFolders', {
            value: vi.fn(() => ({ dispose: subscriptionDisposed })),
            configurable: true
          });
          Object.defineProperty(workspace, 'getConfiguration', {
            value: () => ({ get: () => false }),
            configurable: true
          });
          const extensionUri = URI.file('/extension');
          Object.defineProperty(workspace, 'workspaceFolders', {
            value: [{ uri: URI.file('/project'), name: 'project', index: 0 }],
            configurable: true
          });
          const context = { extensionUri } as unknown as ExtensionContext;

          const activation = activate(context);
          // Effect 4 rejects with the original error; cleanup still runs even if a finalizer also throws.
          yield* Effect.promise(() => expect(activation).rejects.toBe(failure));
          if (cleanupFails) {
            expect(commandDisposed.mock.results).toContainEqual({ type: 'throw', value: cleanupDefect });
          }
          expect(commandDisposed).toHaveBeenCalledTimes(9);
          expect(subscriptionDisposed).toHaveBeenCalledOnce();
          expect(configureAuraPlugin).toHaveBeenCalledTimes(2);
          expect(configureAuraPlugin).toHaveBeenLastCalledWith([], platform === 'web');
          expect(appendToChannel).toHaveBeenCalledTimes(Number(platform === 'web') + Number(writeFails));
          if (writeFails)
            expect(appendToChannel).toHaveBeenCalledWith(expect.stringContaining('language roots remain available'));
          if (platform === 'web') {
            expect(appendToChannel).toHaveBeenCalledWith(
              expect.stringContaining(crossOriginIsolated ? 'project-wide' : 'cross-origin-isolated')
            );
          }
          expect(sdkDisposed).toHaveBeenCalledOnce();

          yield* Effect.promise(() => activate(context));
          expect(commandDisposed).toHaveBeenCalledTimes(9);
          expect(subscriptionDisposed).toHaveBeenCalledOnce();
          expect(sdkDisposed).toHaveBeenCalledOnce();
          const secondRuntime = getRuntime();
          expect(secondRuntime).not.toBe(registerCommandWithRuntime.mock.calls[0][0]);
          yield* Effect.promise(deactivate);
          expect(commandDisposed).toHaveBeenCalledTimes(18);
          expect(subscriptionDisposed).toHaveBeenCalledTimes(2);
          expect(sdkDisposed).toHaveBeenCalledTimes(2);
          yield* Effect.promise(() => secondRuntime.dispose());
          expect(sdkDisposed).toHaveBeenCalledTimes(2);
        })
      )
  );
});
