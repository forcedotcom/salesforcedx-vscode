/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { runTest } from '../runTest';
import { ExtensionProviderService, type SalesforceVSCodeServicesApiV2 } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { ProjectService, ChannelService } from '@salesforce/vscode-services/v2';
import { extensions, workspace } from 'vscode';
import { URI } from 'vscode-uri';
import { configureAuraPlugin, typescriptFileName } from '../../src/typescriptPlugin';

describe('built-in TypeScript plugin configuration', () => {
  const fixture = () => {
    const configurePlugin = vi.fn();
    // Like the real built-in API, this method requires its original receiver.
    const typescriptApi = {
      configurations: configurePlugin,
      configurePlugin(name: string, configuration: unknown) {
        this.configurations(name, configuration);
      }
    };
    const getAPI = vi.fn(() => typescriptApi);
    const activate = vi.fn(() => Promise.resolve({ getAPI }));
    const channel = vi.fn(() => Effect.void);
    const getStateFolder = vi.fn(() => Effect.succeed(URI.parse('memfs://org/project/.sfdx')));
    vi.mocked(extensions.getExtension).mockReturnValue({ activate } as unknown as ReturnType<
      typeof extensions.getExtension
    >);
    const layer = Layer.mergeAll(
      Layer.succeed(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: { services: { ProjectService, ChannelService } }
        } as unknown as SalesforceVSCodeServicesApiV2)
      }),
      Layer.succeed(ProjectService, {
        getStateFolder
      } as unknown as ProjectService['Service']),
      Layer.succeed(ChannelService, { appendToChannel: channel } as unknown as ChannelService['Service'])
    );
    return {
      activate,
      getAPI,
      configurePlugin,
      channel,
      getStateFolder,
      run: Effect.fn('test.configureAuraPlugin')(function* (
        roots: readonly URI[] = [URI.parse('memfs://org/project/force-app/main/default/aura')]
      ) {
        return yield* configureAuraPlugin(roots, true).pipe(Effect.provide(yield* Layer.build(layer)));
      })
    };
  };

  it('awaits activation then configures the built-in API with TS host paths', () =>
    runTest(
      Effect.gen(function* () {
        const test = fixture();
        yield* test.run();
        expect(test.activate).toHaveBeenCalledOnce();
        expect(test.getAPI).toHaveBeenCalledWith(0);
        expect(test.configurePlugin).toHaveBeenCalledWith('@salesforce/aura-typescript-plugin', {
          enable: true,
          roots: ['/memfs/org/project/force-app/main/default/aura'],
          declarationsPath: '/memfs/org/project/.sfdx/typings/aura/aura.d.ts',
          activationMode: 'always'
        });
      })
    ));

  it('disables contextual assistance when discovery no longer finds Aura roots', () =>
    runTest(
      Effect.gen(function* () {
        const test = fixture();
        yield* test.run([]);
        expect(test.getStateFolder).not.toHaveBeenCalled();
        expect(test.configurePlugin).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ enable: false, roots: [] })
        );
      })
    ));

  it('points to the declaration written in the second workspace folder when only it contains Aura', () =>
    runTest(
      Effect.gen(function* () {
        const test = fixture();
        const secondFolder = { uri: URI.parse('memfs://org/second'), name: 'second', index: 1 };
        vi.mocked(workspace.getWorkspaceFolder).mockReturnValueOnce(secondFolder);
        yield* test.run([URI.parse('memfs://org/second/force-app/main/default/aura')]);
        expect(test.configurePlugin).toHaveBeenCalledWith('@salesforce/aura-typescript-plugin', {
          enable: true,
          roots: ['/memfs/org/second/force-app/main/default/aura'],
          declarationsPath: '/memfs/org/second/.sfdx/typings/aura/aura.d.ts',
          activationMode: 'always'
        });
      })
    ));

  it('logs an unavailable built-in extension without failing markup startup', () =>
    runTest(
      Effect.gen(function* () {
        const test = fixture();
        vi.mocked(extensions.getExtension).mockReturnValue(undefined);
        yield* test.run();
        expect(test.channel).toHaveBeenCalled();
        expect(test.configurePlugin).not.toHaveBeenCalled();
      })
    ));

  it('preserves spaces and remote authority in browser filenames', () => {
    const uri = URI.parse('memfs://org/project%20one/aura');
    expect(typescriptFileName(true)(uri)).toBe('/memfs/org/project one/aura');
    expect(typescriptFileName(true)(URI.parse('memfs:/project/aura'))).toBe('/memfs/ts-nul-authority/project/aura');
  });

  it('uses native filesystem paths for desktop filenames', () => {
    const uri = URI.file('/project one/aura');
    expect(typescriptFileName(false)(uri)).toBe(uri.fsPath);
  });
});
