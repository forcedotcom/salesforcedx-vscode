/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Runtime from 'effect/Runtime';
import * as Schema from 'effect/Schema';
import { PassThrough } from 'node:stream';
import {
  createConnection,
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
  InitializeRequest,
  InitializedNotification,
  CompletionRequest,
  HoverRequest,
  DefinitionRequest,
  DidOpenTextDocumentNotification,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidChangeWorkspaceFoldersNotification,
  ShutdownRequest,
  CancellationTokenSource,
  type InitializeParams,
  type InitializeResult
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { registerAuraMarkupServer } from '../src/auraServer';

type Tag = { name: string; type: string; attributes: { name: string }[] };
const root = 'memfs://host/project';
const componentUri = `${root}/custom-package/main/default/aura/Hello/Hello.cmp`;
const markup =
  '<aura:component description="Custom documentation">\n<aura:attribute name="title" type="String" description="Title documentation"/>\n😀 {!v.title}<lightning:button label="{!v.title}" onclick="{!c.save}"/>\n</aura:component>';
const initialFiles = (): Map<string, string> =>
  new Map([
    [
      `${root}/sfdx-project.json`,
      Schema.encodeSync(Schema.parseJson(Schema.Unknown))({ packageDirectories: [{ path: 'custom-package' }] })
    ],
    [componentUri, markup],
    [componentUri.replace('.cmp', 'Controller.js'), '({save: function() {}})']
  ]);

const withServer =
  (files = initialFiles(), workspaceRoots = [root], beforeRead = (_uri: string) => Effect.void) =>
  <A, E>(
    use: (server: {
      client: ReturnType<typeof createProtocolConnection>;
      ready: Deferred.Deferred<void>;
      tags: Queue.Queue<Tag>;
      deleted: Queue.Queue<string>;
      initialize: Effect.Effect<InitializeResult>;
    }) => Effect.Effect<A, E>
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* Effect.runtime();
        const runSync = Runtime.runSync(runtime);
        const runPromise = Runtime.runPromise(runtime);
        const toServer = new PassThrough();
        const toClient = new PassThrough();
        const connection = createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient));
        const client = createProtocolConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer));
        const ready = yield* Deferred.make<void>();
        const tags = yield* Queue.unbounded<Tag>();
        const deleted = yield* Queue.unbounded<string>();
        registerAuraMarkupServer(connection);
        connection.onRequest('test/barrier', () => true);
        client.onRequest('workspace/stat', (params: { uri: ReturnType<URI['toJSON']> }) => {
          const uri = URI.revive(params.uri).toString();
          return {
            stat: files.has(uri)
              ? { type: 'file', exists: true, ctime: 0, mtime: 0, size: files.get(uri)?.length ?? 0 }
              : undefined
          };
        });
        client.onNotification('custom/auraServerReady', () => Deferred.succeed(ready, undefined).pipe(runSync));
        client.onNotification('salesforce/tagAdded', (params: { taginfo: Tag }) => {
          if (params.taginfo.type === 'CUSTOM') Queue.offer(tags, params.taginfo).pipe(runSync);
        });
        client.onNotification('salesforce/tagDeleted', (name: string) => Queue.offer(deleted, name).pipe(runSync));
        client.onRequest('workspace/readFile', (params: { uri: ReturnType<URI['toJSON']> }) => {
          const uri = URI.revive(params.uri).toString();
          return beforeRead(uri).pipe(
            Effect.as(files.has(uri) ? { content: files.get(uri) } : { error: 'Not found' }),
            runPromise
          );
        });
        client.onRequest('workspace/findFiles', (params: { baseFolderUri: string }) => ({
          uris: [...files.keys()].filter(
            uri => uri.startsWith(`${params.baseFolderUri}/`) && /\.(cmp|app|evt|intf)$/.test(uri)
          )
        }));
        client.listen();
        connection.listen();
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => client.sendRequest(ShutdownRequest.type)).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                client.dispose();
                connection.dispose();
                toServer.destroy();
                toClient.destroy();
              })
            )
          )
        );
        const initialize = Effect.promise(() =>
          client.sendRequest(InitializeRequest.type, {
            processId: null,
            rootUri: null,
            capabilities: {},
            workspaceFolders: workspaceRoots.map(uri => ({ uri, name: uri }))
          } satisfies InitializeParams)
        );
        return yield* use({ client, ready, tags, deleted, initialize });
      })
    );

const start = Effect.fn('Test.start')(function* (server: Parameters<Parameters<ReturnType<typeof withServer>>[0]>[0]) {
  const result = yield* server.initialize;
  yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
  yield* Deferred.await(server.ready);
  yield* Queue.takeAll(server.tags);
  return result;
});
const open = (client: ReturnType<typeof createProtocolConnection>, uri: string, text: string) =>
  Effect.promise(() =>
    client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri, text, version: 1, languageId: 'html' }
    })
  );

describe('Aura markup over real JSON-RPC streams', () => {
  it('skips incomplete live attributes and serializes optional text without placeholders', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = initialFiles();
        const text =
          '<aura:component><aura:attribute/><aura:attribute name=""/><aura:attribute name="onlyName"/><aura:attribute name="typed" type="String"/><aura:attribute name="documented" description="Docs"/><aura:attribute name="full" type="String" description="  Docs  "/><aura:if><aura:attribute name="nested"/></aura:if></aura:component>';
        files.set(componentUri, text);
        yield* withServer(files)(
          Effect.fn('Test.attributeIngestion')(function* (server) {
            yield* server.initialize;
            yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
            yield* Deferred.await(server.ready);
            const tag = yield* Queue.take(server.tags);
            expect(tag.attributes).toEqual([
              { name: 'onlyName', location: expect.any(Object) },
              { name: 'typed', type: 'String', location: expect.any(Object) },
              { name: 'documented', documentation: 'Docs', location: expect.any(Object) },
              { name: 'full', type: 'String', documentation: '  Docs  ', location: expect.any(Object) }
            ]);
            const list = yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'));
            expect(yield* Schema.encode(Schema.parseJson(Schema.Unknown))(tag.attributes)).not.toContain(
              '"documentation":""'
            );
            expect(list).not.toContain('"type":""');
            expect(list).not.toContain('"_id":"Option"');
            expect(yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(list)).toContainEqual([
              'c:Hello',
              expect.objectContaining({ attributes: tag.attributes })
            ]);
          })
        );
      })
    ));

  it('indexes before ready and queues requests made during startup', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* withServer(initialFiles(), [root], uri =>
          uri === componentUri
            ? Deferred.succeed(entered, undefined).pipe(Effect.zipRight(Deferred.await(release)))
            : Effect.void
        )(
          Effect.fn('Test.startup')(function* (server) {
            const capabilities = yield* server.initialize;
            expect(capabilities).toMatchObject({ capabilities: { hoverProvider: true, definitionProvider: true } });
            yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
            yield* Deferred.await(entered);
            expect(yield* Deferred.isDone(server.ready)).toBe(false);
            const pendingList = server.client.sendRequest<string>('salesforce/listComponents');
            yield* Deferred.succeed(release, undefined);
            yield* Deferred.await(server.ready);
            const tag = yield* Queue.take(server.tags);
            expect(tag).toMatchObject({ name: 'c:Hello', attributes: [{ name: 'title' }] });
            const list = yield* Effect.promise(() => pendingList);
            expect(yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(list)).toContainEqual([
              'c:Hello',
              expect.objectContaining({ file: componentUri })
            ]);
          })
        );
      })
    ));

  it('returns real insertion edits, static/custom docs, UTF16 definitions, and controller fallback', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.features')(function* (server) {
          const result = yield* start(server);
          expect(result).not.toHaveProperty('capabilities.signatureHelpProvider');
          expect(result).not.toHaveProperty('capabilities.referencesProvider');
          expect(result).not.toHaveProperty('capabilities.typeDefinitionProvider');
          expect(result).not.toHaveProperty('capabilities.completionProvider.resolveProvider');
          yield* open(server.client, componentUri, markup);
          yield* Queue.take(server.tags);
          const doc = TextDocument.create(componentUri, 'html', 1, markup);
          const hover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.indexOf('lightning:button') + 5)
            })
          );
          expect(yield* Schema.encode(Schema.parseJson(Schema.Unknown))(hover)).toContain('button');
          const definition = yield* Effect.promise(() =>
            server.client.sendRequest(DefinitionRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.indexOf('v.title') + 3)
            })
          );
          expect(definition).toEqual({
            uri: componentUri,
            range: {
              start: doc.positionAt(markup.indexOf('name="title"') + 'name="'.length),
              end: doc.positionAt(markup.indexOf('name="title"') + 'name="title'.length)
            }
          });
          const attributeBinding = yield* Effect.promise(() =>
            server.client.sendRequest(DefinitionRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.lastIndexOf('v.title') + 3)
            })
          );
          expect(attributeBinding).toEqual(definition);
          const controller = yield* Effect.promise(() =>
            server.client.sendRequest(DefinitionRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.indexOf('c.save') + 3)
            })
          );
          expect(controller).toMatchObject({ uri: componentUri.replace('.cmp', 'Controller.js') });
          const queryUri = `${root}/custom-package/aura/Query/Query.cmp`;
          yield* open(server.client, queryUri, '<c:');
          yield* Queue.take(server.tags);
          const completion = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri: queryUri },
              position: { line: 0, character: 3 }
            })
          );
          expect(completion).toMatchObject({
            items: expect.arrayContaining([
              expect.objectContaining({
                label: 'c:Hello',
                textEdit: expect.objectContaining({ newText: expect.stringContaining('c:Hello') })
              })
            ])
          });
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri: queryUri, version: 2 },
              contentChanges: [{ text: '<c:Hello title="value"/>' }]
            })
          );
          yield* Queue.take(server.tags);
          const customHover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri: queryUri },
              position: { line: 0, character: 5 }
            })
          );
          expect(yield* Schema.encode(Schema.parseJson(Schema.Unknown))(customHover)).toContain('Custom documentation');
          const attributeHover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri: queryUri },
              position: { line: 0, character: 11 }
            })
          );
          expect(yield* Schema.encode(Schema.parseJson(Schema.Unknown))(attributeHover)).toContain(
            'Title documentation'
          );
        })
      )
    ));

  it('keeps unsaved text through disk updates, restores on close, and removes deleted directories', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = initialFiles();
        yield* withServer(files)(
          Effect.fn('Test.buffers')(function* (server) {
            yield* start(server);
            yield* open(server.client, componentUri, markup.replaceAll('title', 'unsaved'));
            expect(yield* Queue.take(server.tags)).toMatchObject({ attributes: [{ name: 'unsaved' }] });
            files.set(componentUri, markup.replaceAll('title', 'disk'));
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
                changes: [{ uri: componentUri, type: 2 }]
              })
            );
            expect(yield* Queue.take(server.tags)).toMatchObject({ attributes: [{ name: 'unsaved' }] });
            yield* Effect.promise(() =>
              server.client.sendNotification(DidCloseTextDocumentNotification.type, {
                textDocument: { uri: componentUri }
              })
            );
            expect(yield* Queue.take(server.tags)).toMatchObject({ attributes: [{ name: 'disk' }] });
            files.delete(componentUri);
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
                changes: [{ uri: componentUri.slice(0, componentUri.lastIndexOf('/')), type: 3 }]
              })
            );
            expect(yield* Queue.take(server.deleted)).toBe('c:Hello');
          })
        );
      })
    ));

  it('finds new roots and internal namespace components across remote workspaces', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = new Map<string, string>();
        const secondRoot = 'vscode-remote://other/workspace';
        yield* withServer(files, [root, secondRoot])(
          Effect.fn('Test.discovery')(function* (server) {
            yield* start(server);
            files.set(`${secondRoot}/module/components/company/Card/Card.cmp`, '<aura:component/>');
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
                changes: [{ uri: `${secondRoot}/module/components`, type: 1 }]
              })
            );
            expect(yield* Queue.take(server.tags)).toMatchObject({ name: 'company:Card' });
          })
        );
      })
    ));

  it('indexes added workspace folders and removes their tags even while documents stay open', () =>
    Effect.runPromise(
      withServer(
        initialFiles(),
        []
      )(
        Effect.fn('Test.workspaceFolders')(function* (server) {
          yield* start(server);
          const folder = { uri: root, name: 'project' };
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWorkspaceFoldersNotification.type, {
              event: { added: [folder], removed: [] }
            })
          );
          expect(yield* Queue.take(server.tags)).toMatchObject({ name: 'c:Hello' });
          yield* open(server.client, componentUri, markup);
          yield* Queue.take(server.tags);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWorkspaceFoldersNotification.type, {
              event: { added: [], removed: [folder] }
            })
          );
          expect(yield* Queue.take(server.deleted)).toBe('c:Hello');
        })
      )
    ));

  it('cancels requests waiting for initialization', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.cancel')(function* (server) {
          yield* server.initialize;
          const source = new CancellationTokenSource();
          const request = server.client.sendRequest(
            CompletionRequest.type,
            { textDocument: { uri: componentUri }, position: { line: 0, character: 1 } },
            source.token
          );
          source.cancel();
          yield* Effect.promise(() => expect(request).rejects.toMatchObject({ code: -32_800 }));
          source.dispose();
        })
      )
    ));
  it('completes HTML and system tags in auxiliary markup without taking JavaScript ownership', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.markupKinds')(function* (server) {
          yield* start(server);
          const designUri = componentUri.replace('.cmp', '.design');
          yield* open(server.client, designUri, '<aura:');
          const aura = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri: designUri },
              position: { line: 0, character: 6 }
            })
          );
          expect(aura).toMatchObject({
            items: expect.arrayContaining([expect.objectContaining({ label: 'aura:attribute' })])
          });
          const docUri = componentUri.replace('.cmp', '.auradoc');
          yield* open(server.client, docUri, '<di');
          const html = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri: docUri },
              position: { line: 0, character: 3 }
            })
          );
          expect(html).toMatchObject({
            items: expect.arrayContaining([
              expect.objectContaining({ label: 'div', textEdit: expect.objectContaining({ newText: 'div' }) })
            ])
          });
          const jsUri = componentUri.replace('.cmp', 'Controller.js');
          yield* open(server.client, jsUri, '$A.');
          const js = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri: jsUri },
              position: { line: 0, character: 3 }
            })
          );
          expect(js).toEqual({ items: [], isIncomplete: false });
        })
      )
    ));

  it('does not publish stale startup reads over unsaved buffers', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const files = initialFiles();
        yield* withServer(files, [root], uri =>
          uri === componentUri
            ? Deferred.succeed(entered, undefined).pipe(Effect.zipRight(Deferred.await(release)))
            : Effect.void
        )(
          Effect.fn('Test.startupChanges')(function* (server) {
            yield* server.initialize;
            yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
            yield* Deferred.await(entered);
            files.set(componentUri, markup.replaceAll('title', 'disk'));
            yield* open(server.client, componentUri, markup.replaceAll('title', 'unsaved'));
            yield* open(server.client, `${root}/custom-package/aura/Unsaved/Unsaved.cmp`, '<aura:component/>');
            yield* Effect.promise(() => server.client.sendRequest('test/barrier'));
            yield* Deferred.succeed(release, undefined);
            yield* Deferred.await(server.ready);
            const list = yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'));
            expect(yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(list)).toContainEqual([
              'c:Unsaved',
              expect.objectContaining({ name: 'c:Unsaved' })
            ]);
            expect(yield* Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))(list)).toContainEqual([
              'c:Hello',
              expect.objectContaining({ attributes: [expect.objectContaining({ name: 'unsaved' })] })
            ]);
          })
        );
      })
    ));
});
