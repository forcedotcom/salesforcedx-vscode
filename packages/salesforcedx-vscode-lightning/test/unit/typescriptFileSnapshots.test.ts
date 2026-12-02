/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, type SalesforceVSCodeServicesApi } from '@salesforce/effect-ext-utils';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import { isUndefined } from 'effect/Predicate';
import * as Scope from 'effect/Scope';
import * as Schema from 'effect/Schema';
import * as Exit from 'effect/Exit';
import { ProjectService } from 'salesforcedx-vscode-services/src/core/projectService';
import { ChannelService } from 'salesforcedx-vscode-services/src/vscode/channelService';
import { FileChangePubSub } from 'salesforcedx-vscode-services/src/vscode/fileChangePubSub';
import { FsService, FsServiceError } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { extensions, workspace, type TextDocument } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { createAuraPluginConfiguration } from '../../src/typescriptPlugin';
import { runTest } from '../runTest';

const root = URI.parse('memfs://org/project/aura');
const helperUri = URI.parse('memfs://org/project/aura/Demo/DemoHelper.js');
const controller = (base = root) =>
  ({
    uri: base.with({ path: `${base.path}/Demo/DemoController.js` }),
    getText: () => '({ run: function(component, event, helper) { helper.save(); } })'
  }) as unknown as TextDocument;
const document = (text: string) => ({ uri: helperUri, getText: () => text }) as unknown as TextDocument;
const setDocuments = (...documents: TextDocument[]) =>
  Object.defineProperty(workspace, 'textDocuments', { value: documents, configurable: true });
const missing = (uri: URI, code = 'FileNotFound') =>
  new FsServiceError({
    cause: Object.assign(new Error(code), { code }),
    message: code,
    function: 'readFile',
    filePath: uri.toString()
  });
const waitFor = (check: () => void) => Effect.promise(() => vi.waitFor(check));

const fixture = Effect.fn('test.auraFileSnapshots')(function* () {
  vi.stubGlobal('crossOriginIsolated', false);
  const opened = new Set<Parameters<typeof workspace.onDidOpenTextDocument>[0]>();
  const closed = new Set<Parameters<typeof workspace.onDidCloseTextDocument>[0]>();
  const changed = new Set<Parameters<typeof workspace.onDidChangeTextDocument>[0]>();
  const configured = new Set<Parameters<typeof workspace.onDidChangeConfiguration>[0]>();
  const folders = new Set<Parameters<typeof workspace.onDidChangeWorkspaceFolders>[0]>();
  Object.defineProperties(workspace, {
    onDidChangeWorkspaceFolders: {
      configurable: true,
      value: (listener: Parameters<typeof workspace.onDidChangeWorkspaceFolders>[0]) => {
        folders.add(listener);
        return { dispose: () => folders.delete(listener) };
      }
    },
    onDidOpenTextDocument: {
      configurable: true,
      value: (listener: Parameters<typeof workspace.onDidOpenTextDocument>[0]) => {
        opened.add(listener);
        return { dispose: () => opened.delete(listener) };
      }
    },
    onDidCloseTextDocument: {
      configurable: true,
      value: (listener: Parameters<typeof workspace.onDidCloseTextDocument>[0]) => {
        closed.add(listener);
        return { dispose: () => closed.delete(listener) };
      }
    },
    onDidChangeTextDocument: {
      configurable: true,
      value: (listener: Parameters<typeof workspace.onDidChangeTextDocument>[0]) => {
        changed.add(listener);
        return { dispose: () => changed.delete(listener) };
      }
    },
    onDidChangeConfiguration: {
      configurable: true,
      value: (listener: Parameters<typeof workspace.onDidChangeConfiguration>[0]) => {
        configured.add(listener);
        return { dispose: () => configured.delete(listener) };
      }
    }
  });
  const configurePlugin = vi.fn();
  const getStateFolder = vi.fn(() => Effect.succeed(URI.parse('memfs://org/project/.sfdx')));
  vi.mocked(extensions.getExtension).mockReturnValue({
    activate: () => Promise.resolve({ getAPI: () => ({ configurePlugin }) })
  } as unknown as ReturnType<typeof extensions.getExtension>);
  const files = new Map([[helperUri.toString(), '({ save: function(value) {} })']]);
  const readFile = vi.fn((uri: URI) =>
    Effect.suspend(() => {
      if (uri.path.endsWith('/dist/resources/typings/aura.d.ts')) return Effect.succeed('export namespace Aura {}');
      const text = files.get(uri.toString());
      return text === undefined ? Effect.fail(missing(uri)) : Effect.succeed(text);
    })
  );
  const layer = Layer.mergeAll(
    FileChangePubSub.Default,
    Layer.succeed(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        services: { ProjectService, ChannelService, FsService, FileChangePubSub }
      } as unknown as SalesforceVSCodeServicesApi)
    }),
    Layer.succeed(ProjectService, new ProjectService({ getStateFolder } as unknown as ProjectService)),
    Layer.succeed(
      ChannelService,
      new ChannelService({ appendToChannel: () => Effect.void } as unknown as ChannelService)
    ),
    Layer.succeed(FsService, new FsService({ readFile } as unknown as FsService))
  );
  const context = yield* Layer.build(layer);
  const changes = yield* FileChangePubSub.pipe(Effect.provide(context));
  const start = Effect.fn('test.startSnapshotConfiguration')(function* (scope?: Scope.Scope) {
    const create = createAuraPluginConfiguration(URI.file('/extension'), true).pipe(Effect.provide(context));
    const configure = yield* isUndefined(scope) ? create : create.pipe(Scope.extend(scope));
    return (roots: readonly URI[]) => configure(roots).pipe(Effect.provide(context));
  });
  return {
    configurePlugin,
    getStateFolder,
    files,
    readFile,
    start,
    changes,
    opened,
    closed,
    configured,
    folders,
    change: (doc: TextDocument) =>
      changed.forEach(listener => listener({ document: doc, contentChanges: [], reason: undefined })),
    latest: () => configurePlugin.mock.calls.at(-1)?.[1]
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setDocuments();
  Object.defineProperty(workspace, 'workspaceFolders', { value: [], configurable: true });
});

it('resolves and deduplicates the complete native configuration when only the state folder changes', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      vi.stubGlobal('crossOriginIsolated', true);
      test.getStateFolder.mockReturnValue(Effect.succeed(URI.parse('memfs://org/old/.sfdx')));
      const configure = yield* test.start();
      yield* configure([root]);
      test.getStateFolder.mockReturnValue(Effect.succeed(URI.parse('memfs://org/new/.sfdx')));
      yield* configure([root]);
      expect(test.configurePlugin).toHaveBeenCalledTimes(2);
      expect(test.latest()).toMatchObject({
        declarationsPath: '/memfs/org/new/.sfdx/typings/aura/aura.d.ts',
        roots: ['/memfs/org/project/aura']
      });
      yield* configure([root]);
      expect(test.configurePlugin).toHaveBeenCalledTimes(2);
      expect(test.getStateFolder).toHaveBeenCalledTimes(3);
    })
  ));

it.each(['delete', 'change'] as const)(
  'invalidates a blocked helper read before a queued filesystem %s can publish stale contents',
  type =>
    runTest(
      Effect.gen(function* () {
        setDocuments(controller());
        const test = yield* fixture();
        const configure = yield* test.start();
        yield* configure([root]);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<string>();
        test.readFile.mockImplementationOnce(() =>
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
        );
        yield* PubSub.publish(test.changes, { type: 'change', uri: helperUri });
        yield* Deferred.await(started);
        if (type === 'delete') test.files.delete(helperUri.toString());
        else test.files.set(helperUri.toString(), '({ fresh: function() {} })');
        yield* PubSub.publish(test.changes, { type, uri: helperUri });
        yield* Deferred.succeed(release, '({ stale: function() {} })');
        yield* waitFor(() =>
          expect(test.latest()).toMatchObject({
            auraFileSnapshots:
              type === 'delete'
                ? [expect.objectContaining({ fileName: '/memfs/org/project/.sfdx/typings/aura/aura.d.ts' })]
                : expect.arrayContaining([expect.objectContaining({ text: '({ fresh: function() {} })' })])
          })
        );
        yield* Effect.log(
          yield* Schema.encode(Schema.parseJson(Schema.Unknown))({
            filesystem: type,
            configurations: test.configurePlugin.mock.calls
          })
        );
        expect(test.configurePlugin).toHaveBeenCalledTimes(2);
      })
    )
);

it('uses one resolved declaration path for both comparison and the snapshot payload', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      test.getStateFolder
        .mockReturnValueOnce(Effect.succeed(URI.parse('memfs://org/old/.sfdx')))
        .mockReturnValue(Effect.succeed(URI.parse('memfs://org/new/.sfdx')));
      const configure = yield* test.start();
      yield* configure([root]);
      expect(test.getStateFolder).toHaveBeenCalledOnce();
      expect(test.latest()).toMatchObject({
        declarationsPath: '/memfs/org/old/.sfdx/typings/aura/aura.d.ts',
        auraFileSnapshots: expect.arrayContaining([
          expect.objectContaining({ fileName: '/memfs/org/old/.sfdx/typings/aura/aura.d.ts' })
        ])
      });
    })
  ));

it('refreshes the same Aura roots through the actual workspace-folder event subscription', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      vi.stubGlobal('crossOriginIsolated', true);
      const oldFolder = { uri: URI.parse('memfs://org/old'), name: 'old', index: 0 };
      const newFolder = { uri: URI.parse('memfs://org/new'), name: 'new', index: 0 };
      Object.defineProperty(workspace, 'workspaceFolders', { value: [oldFolder], configurable: true });
      test.getStateFolder.mockImplementation(() =>
        Effect.sync(() => Utils.joinPath(workspace.workspaceFolders![0].uri, '.sfdx'))
      );
      const configure = yield* test.start();
      yield* configure([root]);
      Object.defineProperty(workspace, 'workspaceFolders', { value: [newFolder], configurable: true });
      test.folders.forEach(listener => listener({ added: [newFolder], removed: [oldFolder] }));
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          declarationsPath: '/memfs/org/new/.sfdx/typings/aura/aura.d.ts',
          roots: ['/memfs/org/project/aura']
        })
      );
      expect(test.configurePlugin).toHaveBeenCalledTimes(2);
    })
  ));

it('rejects the old read when the open controller switches helpers within the same roots', () =>
  runTest(
    Effect.gen(function* () {
      const previous = controller();
      setDocuments(previous);
      const test = yield* fixture();
      const configure = yield* test.start();
      yield* configure([root]);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<string>();
      test.readFile.mockImplementationOnce(() =>
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
      );
      yield* PubSub.publish(test.changes, { type: 'change', uri: helperUri });
      yield* Deferred.await(started);
      const next = { ...controller(), uri: root.with({ path: `${root.path}/Other/OtherController.js` }) };
      test.files.set(
        root.with({ path: `${root.path}/Other/OtherHelper.js` }).toString(),
        '({ currentB: function() {} })'
      );
      setDocuments(next);
      test.closed.forEach(listener => listener(previous));
      test.opened.forEach(listener => listener(next));
      yield* Deferred.succeed(release, '({ staleA: function() {} })');
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          auraFileSnapshots: expect.arrayContaining([
            expect.objectContaining({ text: '({ currentB: function() {} })' })
          ])
        })
      );
      expect(test.configurePlugin).toHaveBeenCalledTimes(2);
    })
  ));

it('seeds only open Aura siblings, reuses declaration text, and deduplicates unchanged controller edits', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      const configure = yield* test.start();
      yield* configure([root]);
      expect(test.latest()).toMatchObject({
        enable: true,
        roots: ['/memfs/org/project/aura'],
        auraFileSnapshots: [
          { fileName: '/memfs/org/project/.sfdx/typings/aura/aura.d.ts', text: 'export namespace Aura {}' },
          { fileName: '/memfs/org/project/aura/Demo/DemoHelper.js', text: '({ save: function(value) {} })' }
        ]
      });
      expect(workspace.textDocuments).toHaveLength(1);
      const count = test.readFile.mock.calls.length;
      test.change(controller());
      expect(test.readFile).toHaveBeenCalledTimes(count);
      yield* PubSub.publish(test.changes, {
        type: 'change',
        uri: root.with({ path: `${root.path}/Other/OtherHelper.js` })
      });
      yield* PubSub.publish(test.changes, { type: 'change', uri: helperUri });
      yield* waitFor(() => expect(test.readFile.mock.calls.length).toBeGreaterThan(count));
      expect(test.readFile).toHaveBeenCalledTimes(count + 1);
      expect(test.configurePlugin).toHaveBeenCalledOnce();
      expect(
        test.readFile.mock.calls.filter(([uri]) => uri.path.endsWith('/dist/resources/typings/aura.d.ts'))
      ).toHaveLength(1);
    })
  ));

it('rechecks disposal at the native configuration write after asynchronous metadata resolution', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<URI>();
      test.getStateFolder.mockImplementationOnce(() =>
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
      );
      const scope = yield* Scope.make();
      const configure = yield* test.start(scope);
      const pending = yield* configure([root]).pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      yield* Scope.close(scope, Exit.void);
      yield* Deferred.succeed(release, URI.parse('memfs://org/project/.sfdx'));
      yield* Fiber.join(pending);
      expect(test.configurePlugin).toHaveBeenCalledOnce();
      expect(test.latest()).toEqual({ enable: false, roots: [] });
    })
  ));

it('uses dirty buffers and removes deleted or unreadable snapshots after closing the helper', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      const configure = yield* test.start();
      yield* configure([root]);
      const dirty = document('({ dirty: function() {} })');
      setDocuments(controller(), dirty);
      test.change(dirty);
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          auraFileSnapshots: expect.arrayContaining([
            {
              fileName: '/memfs/org/project/aura/Demo/DemoHelper.js',
              text: '({ dirty: function() {} })',
              version: expect.any(String)
            }
          ])
        })
      );
      test.files.delete(helperUri.toString());
      setDocuments(controller());
      test.closed.forEach(listener => listener(dirty));
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          auraFileSnapshots: [expect.objectContaining({ fileName: '/memfs/org/project/.sfdx/typings/aura/aura.d.ts' })]
        })
      );
      test.files.set(helperUri.toString(), '({ recreated: function() {} })');
      yield* PubSub.publish(test.changes, { type: 'create', uri: helperUri });
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          auraFileSnapshots: expect.arrayContaining([
            expect.objectContaining({ text: '({ recreated: function() {} })' })
          ])
        })
      );
      test.readFile.mockImplementation(uri =>
        uri.path.endsWith('Helper.js')
          ? Effect.fail(missing(uri, 'NoPermissions'))
          : Effect.succeed('export namespace Aura {}')
      );
      yield* PubSub.publish(test.changes, { type: 'change', uri: helperUri });
      yield* waitFor(() =>
        expect(test.latest()).toMatchObject({
          auraFileSnapshots: [expect.objectContaining({ fileName: '/memfs/org/project/.sfdx/typings/aura/aura.d.ts' })]
        })
      );
    })
  ));

it('does not publish a late helper read after roots are replaced', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<string>();
      test.readFile.mockImplementation(uri =>
        uri.toString() === helperUri.toString()
          ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.succeed('new contents')
      );
      const configure = yield* test.start();
      const first = yield* Effect.forkScoped(configure([root]));
      yield* Deferred.await(started);
      const next = URI.parse('memfs://other/new/aura');
      setDocuments(controller(next));
      const second = yield* Effect.forkScoped(configure([next]));
      yield* Effect.yieldNow();
      yield* Deferred.succeed(release, 'stale contents');
      yield* Fiber.join(first);
      yield* Fiber.join(second);
      expect(test.configurePlugin).toHaveBeenCalledOnce();
      expect(test.latest()).toMatchObject({
        roots: ['/memfs/other/new/aura'],
        auraFileSnapshots: expect.arrayContaining([
          expect.objectContaining({ fileName: '/memfs/other/new/aura/Demo/DemoHelper.js', text: 'new contents' })
        ])
      });
      yield* configure([]);
      expect(test.latest()).toEqual({ enable: false, roots: [] });
    })
  ));

it('invalidates pending reads before scope disposal disables the plugin', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<string>();
      test.readFile.mockImplementation(uri =>
        uri.toString() === helperUri.toString()
          ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.succeed('declarations')
      );
      const scope = yield* Scope.make();
      const configure = yield* test.start(scope);
      yield* configure([root]).pipe(Effect.forkIn(scope));
      yield* Deferred.await(started);
      yield* Scope.close(scope, Exit.void);
      yield* Deferred.succeed(release, 'late contents');
      yield* Effect.yieldNow();
      expect(test.configurePlugin).toHaveBeenCalledOnce();
      expect(test.latest()).toEqual({ enable: false, roots: [] });
      expect(test.opened.size + test.closed.size + test.configured.size + test.folders.size).toBe(0);
    })
  ));

it('adds and removes the fallback when effective web project-wide capability changes', () =>
  runTest(
    Effect.gen(function* () {
      setDocuments(controller());
      const test = yield* fixture();
      vi.stubGlobal('crossOriginIsolated', true);
      const configuration = workspace.getConfiguration();
      const get = vi.fn().mockReturnValue(true);
      vi.spyOn(workspace, 'getConfiguration').mockReturnValue({ ...configuration, get });
      const configure = yield* test.start();
      yield* configure([root]);
      expect(test.latest()).not.toHaveProperty('auraFileSnapshots');
      get.mockReturnValue(false);
      test.configured.forEach(listener =>
        listener({ affectsConfiguration: section => section.includes('projectWideIntellisense') })
      );
      yield* waitFor(() => expect(test.latest()).toHaveProperty('auraFileSnapshots'));
      get.mockReturnValue(true);
      test.configured.forEach(listener =>
        listener({ affectsConfiguration: section => section.includes('projectWideIntellisense') })
      );
      yield* waitFor(() => expect(test.latest()).not.toHaveProperty('auraFileSnapshots'));
      expect(test.latest()).toMatchObject({ enable: true, roots: ['/memfs/org/project/aura'] });
    })
  ));
