/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { runTest } from '../runTest';
import { ExtensionProviderService, type SalesforceVSCodeServicesApi } from '@salesforce/effect-ext-utils';
import { relativePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { ProjectService } from 'salesforcedx-vscode-services/src/core/projectService';
import { ChannelService } from 'salesforcedx-vscode-services/src/vscode/channelService';
import { FsService, FsServiceError } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { setupAuraProjects } from '../../src/projectSetup';

describe('Aura project config preservation', () => {
  it('uses URI paths with authority, encoded names, and multiple package roots', () => {
    const declaration = URI.parse('memfs://org/project%20one/.sfdx/typings/aura/aura.d.ts');
    const first = URI.parse('memfs://org/project%20one/force-app/main/default/aura');
    const second = URI.parse('memfs://org/project%20one/package%25two/aura');
    expect(Utils.resolvePath(first, relativePath(first.path, declaration.path)).toString()).toBe(
      declaration.toString()
    );
    expect(Utils.resolvePath(second, relativePath(second.path, declaration.path)).toString()).toBe(
      declaration.toString()
    );
  });
});

describe('Aura project setup through extension services', () => {
  const createWorkspace = (otherFolder?: URI) => {
    const folder = URI.parse('memfs://org/project%20one');
    const first = Utils.joinPath(folder, 'force-app/main/default/aura');
    const second = Utils.joinPath(otherFolder ?? folder, 'another-package/aura');
    const declaration = Utils.joinPath(folder, '.sfdx/typings/aura/aura.d.ts');
    const extension = URI.parse('extension://salesforce/aura');
    const contents = new Map([
      [Utils.joinPath(extension, 'dist/resources/typings/aura.d.ts').toString(), 'declare namespace Aura {}'],
      [Utils.joinPath(extension, 'dist/resources/typings/auraGlobals.d.ts').toString(), 'export as namespace Aura;']
    ]);
    const writes = vi.fn((uri: URI, content: string) => Effect.sync(() => contents.set(uri.toString(), content)));
    const channel = vi.fn(() => Effect.void);
    const readFailures = new Map<string, FsServiceError>();
    const isSalesforceProject = vi.fn(() => Effect.succeed(true));
    const findFiles = vi.fn((_include: unknown) =>
      Effect.succeed([Utils.joinPath(first, 'Demo/Demo.cmp'), Utils.joinPath(second, 'Other/Other.cmp')])
    );
    const readFile = (uri: URI) => {
      const failure = readFailures.get(uri.toString());
      if (isNotUndefined(failure)) return Effect.fail(failure);
      return contents.has(uri.toString())
        ? Effect.succeed(contents.get(uri.toString())!)
        : Effect.fail(
            new FsServiceError({
              message: 'missing',
              cause: Object.assign(new Error('missing'), { code: 'FileNotFound' }),
              function: 'readFile',
              filePath: uri.toString()
            })
          );
    };
    const api = { services: { FsService, ProjectService, ChannelService } } as unknown as SalesforceVSCodeServicesApi;
    const layer = Layer.mergeAll(
      Layer.succeed(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
      Layer.succeed(
        FsService,
        new FsService({ readFile, safeWriteFile: writes, writeFile: writes, findFiles } as unknown as FsService)
      ),
      Layer.succeed(
        ProjectService,
        new ProjectService({
          getStateFolder: () => Effect.succeed(Utils.joinPath(folder, '.sfdx')),
          isSalesforceProject
        } as unknown as ProjectService)
      ),
      Layer.succeed(ChannelService, new ChannelService({ appendToChannel: channel } as unknown as ChannelService))
    );
    Object.defineProperty(workspace, 'workspaceFolders', {
      value: [
        { uri: folder, name: 'project', index: 0 },
        ...(isUndefined(otherFolder) ? [] : [{ uri: otherFolder, name: 'other', index: 1 }])
      ],
      configurable: true
    });
    Object.defineProperty(workspace, 'getWorkspaceFolder', {
      value: vi.fn(
        (uri: URI) =>
          workspace.workspaceFolders?.[uri.toString() === second.toString() && isNotUndefined(otherFolder) ? 1 : 0]
      ),
      configurable: true
    });
    return {
      folder,
      first,
      second,
      declaration,
      extension,
      contents,
      writes,
      channel,
      findFiles,
      readFailures,
      isSalesforceProject,
      run: Effect.fn('test.setupAuraProjects')(function* () {
        return yield* setupAuraProjects(extension).pipe(Effect.provide(yield* Layer.build(layer)));
      })
    };
  };

  it.each(['sfdx-project.json', 'force-app/main/default/aura/jsconfig.json'])(
    'retains and logs denied I/O for %s instead of treating it as absence',
    path =>
      runTest(
        Effect.gen(function* () {
          const fixture = createWorkspace();
          const uri = Utils.joinPath(fixture.folder, path).toString();
          const failure = new FsServiceError({
            message: 'denied',
            cause: Object.assign(new Error('denied'), { code: 'NoPermissions' }),
            function: 'readFile',
            filePath: uri
          });
          fixture.readFailures.set(uri, failure);
          expect(yield* fixture.run().pipe(Effect.either)).toEqual(
            expect.objectContaining({ _tag: 'Left', left: failure })
          );
          expect(fixture.channel).toHaveBeenCalledWith(
            expect.stringContaining(path === 'sfdx-project.json' ? 'cannot discover' : 'setup failed')
          );
          expect(fixture.contents.has(Utils.joinPath(fixture.first, 'jsconfig.json').toString())).toBe(false);
        })
      )
  );

  it('retains and logs malformed Salesforce project configuration', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        fixture.contents.set(Utils.joinPath(fixture.folder, 'sfdx-project.json').toString(), '{ malformed');
        expect(yield* fixture.run().pipe(Effect.either)).toEqual(
          expect.objectContaining({ _tag: 'Left', left: expect.objectContaining({ _tag: 'ParseError' }) })
        );
        expect(fixture.channel).toHaveBeenCalledWith(expect.stringContaining('cannot discover package directories'));
        expect(fixture.writes).not.toHaveBeenCalled();
      })
    ));

  it('accepts non-Salesforce and missing workspaces without needing project state', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        fixture.isSalesforceProject.mockReturnValue(Effect.succeed(false));
        fixture.findFiles.mockReturnValue(Effect.succeed([]));
        expect(yield* fixture.run()).toEqual({ auraNamespaceRootUris: [], workspaceType: 'UNKNOWN' });
        Object.defineProperty(workspace, 'workspaceFolders', { value: undefined, configurable: true });
        expect(yield* fixture.run()).toEqual({ auraNamespaceRootUris: [], workspaceType: 'UNKNOWN' });
        expect(fixture.writes).not.toHaveBeenCalled();
      })
    ));

  it('creates isolated package configs, copies declarations once and is idempotent', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        const result = yield* fixture.run();
        expect(result.auraNamespaceRootUris).toHaveLength(2);
        expect(fixture.contents.get(fixture.declaration.toString())).toBe('declare namespace Aura {}');
        expect(
          yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(
            fixture.contents.get(Utils.joinPath(fixture.first, 'jsconfig.json').toString())!
          )
        ).toEqual({
          compilerOptions: { allowJs: true, checkJs: true, noEmit: true },
          include: ['**/*.js', '../../../../.sfdx/typings/aura/auraGlobals.d.ts']
        });
        const count = fixture.writes.mock.calls.length;
        yield* fixture.run();
        expect(fixture.writes).toHaveBeenCalledTimes(count);
      })
    ));

  it('preserves malformed config and recovers after the user repairs it', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        const config = Utils.joinPath(fixture.first, 'jsconfig.json').toString();
        fixture.contents.set(config, '{ malformed');
        yield* fixture.run();
        expect(fixture.contents.get(config)).toBe('{ malformed');
        expect(fixture.channel).toHaveBeenCalled();
        fixture.contents.set(config, '{"compilerOptions":{"checkJs":false}, "include":["Demo/*.js"]}');
        yield* fixture.run();
        expect(yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(fixture.contents.get(config)!)).toEqual({
          compilerOptions: { checkJs: false },
          include: ['Demo/*.js']
        });
      })
    ));

  it('does not shadow ancestor configs or leak Aura globals into them', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        fixture.contents.set(
          'memfs://org/project%20one/tsconfig.json',
          '{"include":["src/**/*.ts"],"compilerOptions":{"strict":true}}'
        );
        yield* fixture.run();
        expect(fixture.contents.has(Utils.joinPath(fixture.first, 'jsconfig.json').toString())).toBe(false);
        expect(fixture.contents.has(Utils.joinPath(fixture.second, 'jsconfig.json').toString())).toBe(false);
        expect(fixture.contents.get('memfs://org/project%20one/tsconfig.json')).toBe(
          '{"include":["src/**/*.ts"],"compilerOptions":{"strict":true}}'
        );
      })
    ));

  it('scopes discovery to every declared SFDX package directory', () =>
    runTest(
      Effect.gen(function* () {
        const fixture = createWorkspace();
        fixture.contents.set(
          Utils.joinPath(fixture.folder, 'sfdx-project.json').toString(),
          '{"packageDirectories":[{"path":"force-app"},{"path":"another-package"}]}'
        );
        yield* fixture.run();
        expect(fixture.findFiles).toHaveBeenCalledTimes(2);
        expect(fixture.findFiles).toHaveBeenCalledWith(
          expect.objectContaining({ base: Utils.joinPath(fixture.folder, 'force-app') })
        );
        expect(fixture.findFiles).toHaveBeenCalledWith(
          expect.objectContaining({ base: Utils.joinPath(fixture.folder, 'another-package') })
        );
      })
    ));

  it.each(['memfs://org/project%20one/nested', 'memfs://second-org/project%20two', 'memfs://org/'])(
    'uses the workspace owner returned by VS Code for %s',
    otherUri =>
      runTest(
        Effect.gen(function* () {
          const other = URI.parse(otherUri);
          const fixture = createWorkspace(other);
          const owner = { uri: other, name: 'owner', index: 1 };
          vi.mocked(workspace.getWorkspaceFolder).mockReturnValue(owner);
          fixture.findFiles.mockReturnValue(Effect.succeed([Utils.joinPath(other, 'Demo/Demo.cmp')]));
          yield* fixture.run();
          expect(fixture.contents.get(Utils.joinPath(other, '.sfdx/typings/aura/aura.d.ts').toString())).toBe(
            'declare namespace Aura {}'
          );
          expect(fixture.contents.has(Utils.joinPath(other, 'jsconfig.json').toString())).toBe(true);
        })
      )
  );

  it('keeps separate declarations and config paths for different workspace authorities', () =>
    runTest(
      Effect.gen(function* () {
        const other = URI.parse('memfs://second-org/project%20two');
        const fixture = createWorkspace(other);
        yield* fixture.run();
        const declaration = Utils.joinPath(other, '.sfdx/typings/aura/aura.d.ts');
        expect(fixture.contents.get(declaration.toString())).toBe('declare namespace Aura {}');
        expect(
          yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(
            fixture.contents.get(Utils.joinPath(fixture.second, 'jsconfig.json').toString())!
          )
        ).toEqual({
          compilerOptions: { allowJs: true, checkJs: true, noEmit: true },
          include: ['**/*.js', '../../.sfdx/typings/aura/auraGlobals.d.ts']
        });
      })
    ));
});
