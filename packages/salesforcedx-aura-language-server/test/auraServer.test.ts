/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Option from 'effect/Option';
import * as Queue from 'effect/Queue';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
// @effect-diagnostics-next-line nodeBuiltinImport:off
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
  FileChangeType,
  DidChangeWorkspaceFoldersNotification,
  DidChangeConfigurationNotification,
  PublishDiagnosticsNotification,
  DocumentFormattingRequest,
  DocumentSymbolRequest,
  FoldingRangeRequest,
  DocumentHighlightRequest,
  SelectionRangeRequest,
  DocumentLinkRequest,
  ShutdownRequest,
  CancellationTokenSource,
  type InitializeParams,
  type InitializeResult,
  type ConfigurationParams,
  type PublishDiagnosticsParams
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { registerAuraMarkupServer } from '../src/auraServer';
import type { AuraMarkupConfiguration } from '../src/configuration';
import { HTML_AUTO_INSERT_REQUEST, type HtmlAutoInsertParams } from '../src/htmlAutoInsert';

type Tag = { name: string; type: string; attributes: { name: string }[] };
const root = 'memfs://host/project';
const namespaceRoot = `${root}/custom-package`;
const configuration: AuraMarkupConfiguration = { auraNamespaceRoots: [{ uri: namespaceRoot, namespace: 'c' }] };
const componentUri = `${root}/custom-package/main/default/aura/Hello/Hello.cmp`;
const markup =
  '<aura:component description="Custom documentation">\n<aura:attribute name="title" type="String" description="Title documentation"/>\n😀 {!v.title}<lightning:button label="{!v.title}" onclick="{!c.save}"/>\n</aura:component>';
const initialFiles = (): Map<string, string> =>
  new Map([
    [
      `${root}/sfdx-project.json`,
      Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))({ packageDirectories: [{ path: 'custom-package' }] })
    ],
    [componentUri, markup],
    [componentUri.replace('.cmp', 'Controller.js'), '({save: function() {}})']
  ]);

const withServer =
  (
    files = initialFiles(),
    config: unknown = configuration,
    beforeRead = (_uri: string) => Effect.void,
    settings?: (items: ConfigurationParams['items']) => unknown
  ) =>
  <A, E>(
    use: (server: {
      client: ReturnType<typeof createProtocolConnection>;
      ready: Deferred.Deferred<void>;
      tags: Queue.Queue<Tag>;
      deleted: Queue.Queue<string>;
      diagnostics: Queue.Queue<PublishDiagnosticsParams>;
      reads: Queue.Queue<string>;
      workspaceRequestUris: Queue.Queue<string>;
      warnings: Queue.Queue<string>;
      settingsRequests: Queue.Queue<ConfigurationParams>;
      initialize: Effect.Effect<InitializeResult>;
    }) => Effect.Effect<A, E>
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* Effect.context();
        const runSync = Effect.runSyncWith(runtime);
        const runPromise = Effect.runPromiseWith(runtime);
        const toServer = new PassThrough();
        const toClient = new PassThrough();
        const connection = createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient));
        const client = createProtocolConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer));
        const ready = yield* Deferred.make<void>();
        const tags = yield* Queue.unbounded<Tag>();
        const deleted = yield* Queue.unbounded<string>();
        const diagnostics = yield* Queue.unbounded<PublishDiagnosticsParams>();
        const reads = yield* Queue.unbounded<string>();
        const workspaceRequestUris = yield* Queue.unbounded<string>();
        const warnings = yield* Queue.unbounded<string>();
        const settingsRequests = yield* Queue.unbounded<ConfigurationParams>();
        registerAuraMarkupServer(connection);
        connection.onRequest('test/barrier', () => true);
        client.onRequest('workspace/configuration', (params: ConfigurationParams) => {
          Queue.offer(settingsRequests, params).pipe(runSync);
          return settings?.(params.items) ?? [];
        });
        client.onRequest('workspace/stat', (params: { uri: ReturnType<URI['toJSON']> }) => {
          const uri = URI.revive(params.uri).toString();
          Queue.offer(workspaceRequestUris, uri).pipe(runSync);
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
        client.onNotification(PublishDiagnosticsNotification.type, params =>
          Queue.offer(diagnostics, params).pipe(runSync)
        );
        client.onNotification('window/logMessage', (params: { message: string }) =>
          Queue.offer(warnings, params.message).pipe(runSync)
        );
        client.onRequest('workspace/readFile', (params: { uri: ReturnType<URI['toJSON']> }) => {
          const uri = URI.revive(params.uri).toString();
          Queue.offer(reads, uri).pipe(runSync);
          Queue.offer(workspaceRequestUris, uri).pipe(runSync);
          return beforeRead(uri).pipe(
            Effect.as(files.has(uri) ? { content: files.get(uri) } : { error: 'Not found' }),
            runPromise
          );
        });
        client.onRequest('workspace/findFiles', (params: { baseFolderUri: string }) => {
          Queue.offer(workspaceRequestUris, params.baseFolderUri).pipe(runSync);
          return {
            uris: [...files.keys()].filter(
              uri => uri.startsWith(`${params.baseFolderUri}/`) && /\.(cmp|app|evt|intf)$/.test(uri)
            )
          };
        });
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
            capabilities: { workspace: { configuration: isNotUndefined(settings) } },
            workspaceFolders: [{ uri: root, name: root }],
            initializationOptions: config
          } satisfies InitializeParams)
        );
        return yield* use({
          client,
          ready,
          tags,
          deleted,
          diagnostics,
          reads,
          workspaceRequestUris,
          warnings,
          settingsRequests,
          initialize
        });
      })
    );

const start = Effect.fn('Test.start')(function* (server: Parameters<Parameters<ReturnType<typeof withServer>>[0]>[0]) {
  const result = yield* server.initialize;
  yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
  yield* Deferred.await(server.ready);
  yield* Queue.clear(server.tags);
  return result;
});
const open = (client: ReturnType<typeof createProtocolConnection>, uri: string, text: string) =>
  Effect.promise(() =>
    client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri, text, version: 1, languageId: 'aura' }
    })
  );

describe('Aura markup over real JSON-RPC streams', () => {
  it('warns about an extraction defect and still indexes neighboring files', () =>
    Effect.runPromise(
      withServer(
        initialFiles().set(
          `${namespaceRoot}/main/default/aura/TooDeep/TooDeep.cmp`,
          `<aura:component>${'<div>'.repeat(20_000)}${'</div>'.repeat(20_000)}</aura:component>`
        )
      )(
        Effect.fn('Test.indexBesideExtractionDefect')(function* (server) {
          yield* server.initialize;
          yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
          yield* Deferred.await(server.ready);
          expect(yield* Queue.take(server.warnings)).toMatch(
            /Could not index Aura component .*TooDeep\.cmp: RangeError/
          );
          expect([...(yield* Queue.clear(server.tags))]).toMatchObject([{ name: 'c:Hello' }]);
        })
      )
    ));

  it('rejects malformed namespace URIs before replacing a working index or issuing filesystem requests', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.invalidRootUpdate')(function* (server) {
          yield* start(server);
          const uri = componentUri.replace('.cmp', '.design');
          yield* open(server.client, uri, '<c:Hello/>');
          yield* Queue.take(server.diagnostics);
          yield* Queue.clear(server.workspaceRequestUris);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, {
              settings: { auraNamespaceRoots: [{ uri: 'file:////foo', namespace: 'bad' }] }
            })
          );
          expect(yield* Queue.take(server.warnings)).toContain('Expected an absolute hierarchical directory URI');
          expect(yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'))).toContain(
            'c:Hello'
          );
          const definition = () =>
            Effect.promise(() =>
              server.client.sendRequest(DefinitionRequest.type, {
                textDocument: { uri },
                position: { line: 0, character: 4 }
              })
            );
          expect(yield* definition()).toMatchObject({ uri: componentUri });
          const completion = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri },
              position: { line: 0, character: 3 }
            })
          );
          expect(completion).toMatchObject({
            items: expect.arrayContaining([expect.objectContaining({ label: 'c:Hello' })])
          });
          expect([...(yield* Queue.clear(server.workspaceRequestUris))]).toEqual([]);
          expect([...(yield* Queue.clear(server.deleted))]).toEqual([]);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, {
              settings: { auraNamespaceRoots: [] }
            })
          );
          expect(yield* Queue.take(server.deleted)).toBe('c:Hello');
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: configuration })
          );
          expect(yield* Queue.take(server.tags)).toMatchObject({ name: 'c:Hello' });
          expect(yield* definition()).toMatchObject({ uri: componentUri });
        })
      )
    ));

  it('fails malformed startup configuration without reporting a ready index or touching the filesystem', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.invalidInitialRoot')(function* (server) {
          yield* Effect.promise(() =>
            expect(
              server.client.sendRequest(InitializeRequest.type, {
                processId: null,
                rootUri: null,
                capabilities: {},
                initializationOptions: { auraNamespaceRoots: [{ uri: 'file:////foo', namespace: 'bad' }] }
              })
            ).rejects.toMatchObject({ code: -32_803 })
          );
          expect(yield* Queue.take(server.warnings)).toContain('Aura configuration');
          yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
          yield* Effect.promise(() =>
            expect(server.client.sendRequest('salesforce/listComponents')).rejects.toMatchObject({ code: -32_803 })
          );
          expect(yield* Deferred.isDone(server.ready)).toBe(false);
          expect([...(yield* Queue.clear(server.workspaceRequestUris))]).toEqual([]);
        })
      )
    ));

  it('publishes missing inline CSS declaration errors at the literal boundary and clears each after correction', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.cssLiteralBoundary')(function* (server) {
          yield* start(server);
          const uri = componentUri.replace('.cmp', '.design');
          yield* open(server.client, uri, '<div style=""/>');
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ diagnostics: [] });
          yield* Effect.forEach(
            ['color:', 'color', 'color: red; width:'],
            Effect.fn('Test.cssBoundaryEdit')(function* (value, index) {
              const version = index * 2 + 2;
              const text = `😀\r\n<div style='${value}'/>`;
              const doc = TextDocument.create(uri, 'aura', version, text);
              const end = text.indexOf(value) + value.length;
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri, version },
                  contentChanges: [{ text }]
                })
              );
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({
                version,
                diagnostics: [
                  expect.objectContaining({
                    source: 'Aura CSS',
                    severity: 1,
                    range: { start: doc.positionAt(end), end: doc.positionAt(end) }
                  })
                ]
              });
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri, version: version + 1 },
                  contentChanges: [{ text: '<div style="color: red; width: 2px"/>' }]
                })
              );
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: version + 1, diagnostics: [] });
            })
          );
        })
      )
    ));

  it('validates decoded XML enum values while publishing raw encoded value ranges', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.entityEnums')(function* (server) {
          yield* start(server);
          const uri = componentUri.replace('.cmp', '.design');
          yield* open(
            server.client,
            uri,
            '<aura:event type="&#67;OMPONENT"/><lightning:formattedNumber style="currenc&#121;"/>'
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 1, diagnostics: [] });
          const rawValue = '&#70;OO';
          const text = `😀\r\n<aura:event type='${rawValue}'/>`;
          const doc = TextDocument.create(uri, 'aura', 2, text);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri, version: 2 },
              contentChanges: [{ text }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            version: 2,
            diagnostics: [
              {
                code: 'aura-event-type',
                severity: 1,
                message: expect.stringContaining("'FOO'"),
                range: {
                  start: doc.positionAt(text.indexOf(rawValue)),
                  end: doc.positionAt(text.indexOf(rawValue) + rawValue.length)
                }
              }
            ]
          });
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri, version: 3 },
              contentChanges: [{ text: '<aura:event type="&#x43;OMPONENT"/>' }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 3, diagnostics: [] });
        })
      )
    ));

  it('honors URI-scoped native CSS flags without confusing HTML configuration changes with Aura roots', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const firstUri = componentUri.replace('.cmp', '.design');
        const secondUri = componentUri.replace('.cmp', '.auradoc');
        const thirdUri = componentUri.replace('.cmp', '.tokens');
        const styleFlags = new Map([[firstUri, false]]);
        const cssFlags = new Map([[secondUri, false]]);
        yield* withServer(
          initialFiles(),
          configuration,
          () => Effect.void,
          items =>
            items.map(item =>
              item.section === 'html.format'
                ? {}
                : item.section === 'html.validate.styles'
                  ? (styleFlags.get(item.scopeUri ?? root) ?? true)
                  : (cssFlags.get(item.scopeUri ?? root) ?? true)
            )
        )(
          Effect.fn('Test.scopedCssSettings')(function* (server) {
            yield* start(server);
            yield* Effect.forEach(
              [firstUri, secondUri, thirdUri],
              Effect.fn('Test.scopedCssDocument')(function* (uri, index) {
                yield* open(server.client, uri, '<div style="color red"/>');
                const published = yield* Queue.take(server.diagnostics);
                expect(published.diagnostics).toHaveLength(index === 2 ? 1 : 0);
                expect(yield* Queue.take(server.settingsRequests)).toEqual({
                  items: ['html.format', 'html.validate.styles', 'css.validate'].map(section => ({
                    scopeUri: uri,
                    section
                  }))
                });
              })
            );
            styleFlags.set(firstUri, true);
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeConfigurationNotification.type, {
                settings: { html: { validate: { styles: true } } }
              })
            );
            const updated = yield* Queue.take(server.diagnostics);
            expect(updated).toMatchObject({
              uri: firstUri,
              diagnostics: [expect.objectContaining({ source: 'Aura CSS' })]
            });
            expect(
              yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'))
            ).toContain('c:Hello');
            expect([...(yield* Queue.clear(server.warnings))]).toEqual([]);
          })
        );
      })
    ));

  it('preserves native HTML formatter options and request tab size, and honors scoped format enable', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const uri = componentUri.replace('.cmp', '.design');
        const disabledUri = componentUri.replace('.cmp', '.auradoc');
        yield* withServer(
          initialFiles(),
          configuration,
          () => Effect.void,
          items =>
            items.map(item =>
              item.section === 'html.format'
                ? item.scopeUri === disabledUri
                  ? { enable: false }
                  : { wrapLineLength: 20, wrapAttributes: 'force', preserveNewLines: true }
                : true
            )
        )(
          Effect.fn('Test.scopedFormatSettings')(function* (server) {
            yield* start(server);
            const text = '<div first="one" second="two"><span>{!v.value}</span></div>';
            yield* open(server.client, uri, text);
            const edits = yield* Effect.promise(() =>
              server.client.sendRequest(DocumentFormattingRequest.type, {
                textDocument: { uri },
                options: { tabSize: 4, insertSpaces: true }
              })
            );
            expect(edits).toEqual([
              expect.objectContaining({ newText: expect.stringContaining('\n    second="two"') })
            ]);
            expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(edits)).toContain('{!v.value}');
            yield* open(server.client, disabledUri, text);
            expect(
              yield* Effect.promise(() =>
                server.client.sendRequest(DocumentFormattingRequest.type, {
                  textDocument: { uri: disabledUri },
                  options: { tabSize: 2, insertSpaces: true }
                })
              )
            ).toEqual([]);
          })
        );
      })
    ));

  it('returns native tag/quote insertion snippets without applying edits', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.autoInsert')(function* (server) {
          yield* start(server);
          const cases: readonly { text: string; kind: HtmlAutoInsertParams['kind']; expected?: string }[] = [
            { text: '<div>', kind: 'autoClose', expected: '$0</div>' },
            { text: '<c:playgroundShell>', kind: 'autoClose', expected: '$0</c:playgroundShell>' },
            { text: '<aura:component>', kind: 'autoClose', expected: '$0</aura:component>' },
            { text: '<div/>', kind: 'autoClose' },
            { text: '<br>', kind: 'autoClose' },
            { text: '<div></', kind: 'autoClose', expected: 'div>' },
            { text: '<div class=', kind: 'autoQuote', expected: '"$1"' },
            { text: '<lightning:formattedNumber style=', kind: 'autoQuote', expected: '"$1"' },
            { text: '<div class="existing"', kind: 'autoQuote' }
          ];
          yield* Effect.forEach(
            cases,
            Effect.fn('Test.insertionCase')(function* (item, index) {
              const uri = `${namespaceRoot}/AutoInsert${index}.design`;
              yield* open(server.client, uri, item.text);
              const doc = TextDocument.create(uri, 'aura', 1, item.text);
              const result = yield* Effect.promise(() =>
                server.client.sendRequest<string | null>(HTML_AUTO_INSERT_REQUEST, {
                  textDocument: { uri },
                  position: doc.positionAt(item.text.length),
                  kind: item.kind
                } satisfies HtmlAutoInsertParams)
              );
              expect(result ?? undefined).toBe(item.expected);
            })
          );
        })
      )
    ));

  it('does not rediscover sources from workspace folders when initialization has no configuration', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.unconfigured')(function* (server) {
          yield* Effect.promise(() =>
            server.client.sendRequest(InitializeRequest.type, {
              processId: null,
              rootUri: root,
              capabilities: {},
              workspaceFolders: [{ uri: root, name: root }]
            })
          );
          yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
          yield* Deferred.await(server.ready);
          expect([...(yield* Queue.clear(server.reads))]).toEqual([]);
          expect([...(yield* Queue.clear(server.tags))]).toEqual([]);
          yield* open(server.client, componentUri, markup);
          const doc = TextDocument.create(componentUri, 'aura', 1, markup);
          const definition = yield* Effect.promise(() =>
            server.client.sendRequest(DefinitionRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.indexOf('v.title') + 3)
            })
          );
          expect(definition).toMatchObject({ uri: componentUri });
          const hover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri: componentUri },
              position: doc.positionAt(markup.indexOf('lightning:button') + 3)
            })
          );
          expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover)).toContain('button');
          expect(
            yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'))
          ).not.toContain('c:Hello');
        })
      )
    ));

  it('rejects stale startup reads after configuration removal and publishes only the newest document diagnostics', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* withServer(initialFiles(), configuration, uri =>
          uri === componentUri
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void
        )(
          Effect.fn('Test.configurationDuringStartup')(function* (server) {
            yield* server.initialize;
            yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
            yield* Deferred.await(entered);
            yield* open(server.client, componentUri, '<aura:event type="FOO"/>');
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                textDocument: { uri: componentUri, version: 2 },
                contentChanges: [{ text: '<aura:event type="COMPONENT"/>' }]
              })
            );
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeConfigurationNotification.type, {
                settings: { auraNamespaceRoots: [] }
              })
            );
            yield* Effect.promise(() => server.client.sendRequest('test/barrier'));
            yield* Deferred.succeed(release, undefined);
            yield* Deferred.await(server.ready);
            expect(
              yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'))
            ).not.toContain('c:Hello');
            expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 2, diagnostics: [] });
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                textDocument: { uri: componentUri, version: 3 },
                contentChanges: [{ text: '<aura:event type="APPLICATION"/>' }]
              })
            );
            expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 3, diagnostics: [] });
            expect([...(yield* Queue.clear(server.tags))]).toEqual([]);
          })
        );
      })
    ));

  it('navigates opening/closing component names and individual interface tokens, with real target ranges', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = initialFiles();
        const interfaceUri = `${namespaceRoot}/aura/namedEntry/namedEntry.intf`;
        const interfaceText =
          '\r\n<aura:interface description="Entry interface documentation"><aura:attribute name="entry" type="String"/></aura:interface>';
        files.set(interfaceUri, interfaceText);
        yield* withServer(files)(
          Effect.fn('Test.markupReferences')(function* (server) {
            yield* start(server);
            const queryUri = `${namespaceRoot}/aura/Query/Query.cmp`;
            const text =
              '<aura:component implements="force:hasRecordId,  c:namedEntry , flexipage:availableForAllPageTypes">😀<c:Hello title="c:Hello"></c:Hello></aura:component>';
            const doc = TextDocument.create(queryUri, 'aura', 1, text);
            yield* open(server.client, queryUri, text);
            yield* Queue.take(server.tags);
            const definitionAt = (offset: number) =>
              Effect.promise(() =>
                server.client.sendRequest(DefinitionRequest.type, {
                  textDocument: { uri: queryUri },
                  position: doc.positionAt(offset)
                })
              );
            const target = TextDocument.create(componentUri, 'aura', 0, markup);
            const expected = { uri: componentUri, range: { start: target.positionAt(1), end: target.positionAt(15) } };
            expect(yield* definitionAt(text.indexOf('<c:Hello') + 2)).toEqual(expected);
            expect(yield* definitionAt(text.indexOf('</c:Hello') + 4)).toEqual(expected);
            expect(yield* definitionAt(text.indexOf('title="c:Hello') + 9)).toBeNull();
            const interfaceDoc = TextDocument.create(interfaceUri, 'aura', 0, interfaceText);
            expect(yield* definitionAt(text.indexOf('c:namedEntry') + 4)).toEqual({
              uri: interfaceUri,
              range: { start: interfaceDoc.positionAt(3), end: interfaceDoc.positionAt(17) }
            });
            expect(yield* definitionAt(text.indexOf('c:namedEntry') - 1)).toBeNull();
            const hover = yield* Effect.promise(() =>
              server.client.sendRequest(HoverRequest.type, {
                textDocument: { uri: queryUri },
                position: doc.positionAt(text.indexOf('c:namedEntry') + 4)
              })
            );
            expect(hover).toMatchObject({
              contents: { value: expect.stringContaining('Entry interface documentation') },
              range: {
                start: doc.positionAt(text.indexOf('c:namedEntry')),
                end: doc.positionAt(text.indexOf('c:namedEntry') + 'c:namedEntry'.length)
              }
            });
            expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover)).toContain('entry');
            const vendorHover = yield* Effect.promise(() =>
              server.client.sendRequest(HoverRequest.type, {
                textDocument: { uri: queryUri },
                position: doc.positionAt(text.indexOf('force:hasRecordId') + 4)
              })
            );
            expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(vendorHover)).toContain(
              'recordId'
            );
            expect(yield* definitionAt(text.indexOf('force:hasRecordId') + 4)).toBeNull();
          })
        );
      })
    ));

  it('uses explicit mixed namespace roots without reading project JSON, retains good configuration after malformed updates, and clears removed open roots', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = initialFiles();
        const coreRoot = 'vscode-remote://core/project/components/aura';
        const coreUri = `${coreRoot}/CoreCard/CoreCard.cmp`;
        files.set(coreUri, '<aura:component/>');
        const config = {
          auraNamespaceRoots: [...configuration.auraNamespaceRoots, { uri: coreRoot, namespace: 'aura' }]
        };
        yield* withServer(
          files,
          config
        )(
          Effect.fn('Test.configuration')(function* (server) {
            yield* start(server);
            const list = () => Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'));
            expect(yield* list()).toContain('aura:CoreCard');
            expect([...(yield* Queue.clear(server.reads))].some(uri => uri.endsWith('sfdx-project.json'))).toBe(false);
            yield* open(server.client, coreUri, '<aura:component/>');
            yield* Queue.take(server.tags);
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeConfigurationNotification.type, {
                settings: { auraNamespaceRoots: [{ uri: coreRoot, namespace: '' }] }
              })
            );
            expect(yield* Queue.take(server.warnings)).toContain('Aura configuration');
            expect(yield* list()).toContain('aura:CoreCard');
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: configuration })
            );
            expect(yield* Queue.take(server.deleted)).toBe('aura:CoreCard');
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                textDocument: { uri: coreUri, version: 2 },
                contentChanges: [
                  { text: '<aura:component><aura:attribute name="own" type="String"/>{!v.own}</aura:component>' }
                ]
              })
            );
            expect(yield* list()).not.toContain('aura:CoreCard');
            expect([...(yield* Queue.clear(server.reads))].some(uri => uri.endsWith('sfdx-project.json'))).toBe(false);
          })
        );
      })
    ));

  it('prefers same-project definitions and preserves component/interface distinction for duplicate names', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const first = 'memfs://one/aura';
        const second = 'memfs://two/aura';
        const firstComponent = `${first}/Card/Card.cmp`;
        const secondComponent = `${second}/Card/Card.cmp`;
        const secondInterface = `${second}/Card/Card.intf`;
        const files = new Map([
          [firstComponent, '<aura:component/>'],
          [secondComponent, '<aura:component/>'],
          [secondInterface, '<aura:interface description="Second interface"/>']
        ]);
        yield* withServer(files, {
          auraNamespaceRoots: [
            { uri: first, namespace: 'c' },
            { uri: second, namespace: 'c' }
          ]
        })(
          Effect.fn('Test.duplicateNames')(function* (server) {
            yield* start(server);
            const uri = `${second}/Query/Query.cmp`;
            const text = '<aura:component implements="c:Card"><c:Card/></aura:component>';
            const doc = TextDocument.create(uri, 'aura', 1, text);
            yield* open(server.client, uri, text);
            yield* Queue.take(server.tags);
            const definitionAt = (offset: number) =>
              Effect.promise(() =>
                server.client.sendRequest(DefinitionRequest.type, {
                  textDocument: { uri },
                  position: doc.positionAt(offset)
                })
              );
            expect(yield* definitionAt(text.indexOf('<c:Card') + 3)).toMatchObject({ uri: secondComponent });
            expect(yield* definitionAt(text.indexOf('c:Card') + 3)).toMatchObject({ uri: secondInterface });
            const outside = 'memfs://outside/Query.cmp';
            yield* open(server.client, outside, '<c:Card/>');
            expect(
              yield* Effect.promise(() =>
                server.client.sendRequest(DefinitionRequest.type, {
                  textDocument: { uri: outside },
                  position: { line: 0, character: 3 }
                })
              )
            ).toBeNull();
          })
        );
      })
    ));

  it('publishes and clears versioned enum diagnostics; completion shares allowed values', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.enumDiagnostics')(function* (server) {
          yield* start(server);
          const uri = componentUri.replace('.cmp', '.evt');
          const text = '😀\r\n<aura:event type="FOO"/>';
          const doc = TextDocument.create(uri, 'aura', 1, text);
          yield* open(server.client, uri, text);
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            uri,
            version: 1,
            diagnostics: [
              {
                source: 'Aura',
                severity: 1,
                code: 'aura-event-type',
                range: { start: doc.positionAt(text.indexOf('FOO')), end: doc.positionAt(text.indexOf('FOO') + 3) }
              }
            ]
          });
          yield* Effect.forEach(
            ['component', 'Application', 'VALUE', '', '"'],
            Effect.fn('Test.validOrIncompleteEvent')(function* (value, index) {
              const version = index + 2;
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri, version },
                  contentChanges: [{ text: value === '"' ? '<aura:event type="FOO' : `<aura:event type="${value}"/>` }]
                })
              );
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri, version, diagnostics: [] });
            })
          );
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri, version: 8 },
              contentChanges: [{ text: '<aura:event type=""/>' }]
            })
          );
          yield* Queue.take(server.diagnostics);
          const completion = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri },
              position: { line: 0, character: 18 }
            })
          );
          expect(completion).toMatchObject({
            items: expect.arrayContaining(
              ['COMPONENT', 'APPLICATION', 'VALUE'].map(label => expect.objectContaining({ label }))
            )
          });
          yield* Effect.promise(() =>
            server.client.sendNotification(DidCloseTextDocumentNotification.type, { textDocument: { uri } })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri, diagnostics: [] });
        })
      )
    ));

  it('derives icon attribute and whole-component hover, completions and errors from the same schema', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.iconSchemaPresentation')(function* (server) {
          yield* start(server);
          const uri = componentUri;
          const text = '<lightning:icon size="massive"/>';
          yield* open(server.client, uri, text);
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            diagnostics: [expect.objectContaining({ source: 'Aura', severity: 1 })]
          });
          yield* Effect.forEach(
            [3, text.indexOf('size') + 1],
            Effect.fn('Test.iconHover')(function* (character) {
              const hover = yield* Effect.promise(() =>
                server.client.sendRequest(HoverRequest.type, {
                  textDocument: { uri },
                  position: { line: 0, character }
                })
              );
              const serialized = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover);
              expect(serialized).toContain('Allowed values:');
              expect(serialized).toContain('xx-small');
              expect(serialized).toContain('Default:');
              expect(serialized).toContain('medium');
            })
          );
          const completion = yield* Effect.promise(() =>
            server.client.sendRequest(CompletionRequest.type, {
              textDocument: { uri },
              position: { line: 0, character: text.indexOf('massive') + 1 }
            })
          );
          expect(completion).toMatchObject({
            items: expect.arrayContaining(
              ['xx-small', 'x-small', 'small', 'medium', 'large'].map(label => expect.objectContaining({ label }))
            )
          });
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri, version: 2 },
              contentChanges: [{ text: '<lightning:icon size="&#115;mall"/>' }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 2, diagnostics: [] });
        })
      )
    ));

  it('uses access and boolean schemas for LSP diagnostics, hover and completion', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.accessAndBooleanPresentation')(function* (server) {
          yield* start(server);
          yield* Effect.forEach(
            [
              {
                tag: 'aura:interface',
                attribute: 'access',
                invalid: 'corgi',
                valid: 'public',
                documentation: 'Allowed values:',
                values: ['global', 'internal', 'privileged', 'public']
              },
              {
                tag: 'lightning:layout',
                attribute: 'multipleRows',
                invalid: '6',
                valid: 'true',
                documentation: 'Allowed values:',
                values: ['true', 'false']
              },
              {
                tag: 'lightning:layoutItem',
                attribute: 'size',
                invalid: '13',
                valid: '12',
                documentation: 'An integer from 1 through 12',
                values: []
              },
              {
                tag: 'lightning:layoutItem',
                attribute: 'flexibility',
                invalid: 'corgi',
                valid: 'auto, no-shrink',
                documentation: 'Allowed values:',
                values: ['auto', 'shrink', 'no-shrink', 'grow', 'no-grow', 'no-flex']
              }
            ],
            Effect.fn('Test.typedAttributePresentation')(function* (
              { tag, attribute, invalid, valid, values, documentation },
              index
            ) {
              const uri = componentUri.replace('.cmp', `Typed${index}.cmp`);
              const text = `<${tag} ${attribute}="${invalid}"/>`;
              const doc = TextDocument.create(uri, 'aura', 1, text);
              yield* open(server.client, uri, text);
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({
                diagnostics: [
                  {
                    source: 'Aura',
                    severity: 1,
                    range: {
                      start: doc.positionAt(text.indexOf(invalid)),
                      end: doc.positionAt(text.indexOf(invalid) + invalid.length)
                    }
                  }
                ]
              });
              yield* Effect.forEach(
                [3, text.indexOf(attribute) + 1],
                Effect.fn('Test.typedAttributeHover')(function* (character) {
                  const hover = yield* Effect.promise(() =>
                    server.client.sendRequest(HoverRequest.type, {
                      textDocument: { uri },
                      position: { line: 0, character }
                    })
                  );
                  const serialized = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover);
                  expect(serialized).toContain(documentation);
                  values.forEach(value => expect(serialized).toContain(value));
                })
              );
              const completion = yield* Effect.promise(() =>
                server.client.sendRequest(CompletionRequest.type, {
                  textDocument: { uri },
                  position: doc.positionAt(text.indexOf(invalid) + 1)
                })
              );
              expect(completion).toMatchObject({
                items: expect.arrayContaining(values.map(label => expect.objectContaining({ label })))
              });
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri, version: 2 },
                  contentChanges: [{ text: text.replace(invalid, valid) }]
                })
              );
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({ version: 2, diagnostics: [] });
            })
          );
        })
      )
    ));

  it('corrects proven vendor types in LSP hover and validation, preserving free-form messages and phone numbers', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.correctedMetadata')(function* (server) {
          yield* start(server);
          yield* Effect.forEach(
            [
              ['lightning:dualListbox', 'messageWhenRangeOverflow', 'Choose fewer options.'],
              ['lightning:dualListbox', 'messageWhenRangeUnderflow', 'Choose more options.'],
              ['lightning:dualListbox', 'messageWhenValueMissing', 'Choose something.'],
              ['lightning:formattedPhone', 'value', '+1 (425) 555-0155 ext 3']
            ],
            Effect.fn('Test.correctedAttribute')(function* ([tag, attribute, value], index) {
              const uri = componentUri.replace('.cmp', `Correction${index}.cmp`);
              const text = `<${tag} ${attribute}="${value}"/>`;
              yield* open(server.client, uri, text);
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({ diagnostics: [] });
              const hover = yield* Effect.promise(() =>
                server.client.sendRequest(HoverRequest.type, {
                  textDocument: { uri },
                  position: { line: 0, character: text.indexOf(attribute) + 1 }
                })
              );
              const serialized = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover);
              expect(serialized).toContain('*string*');
              expect(serialized).toContain('type corrected');
            })
          );
        })
      )
    ));

  it('checks aura:set values against a custom component declaration already indexed from the workspace', () =>
    Effect.runPromise(
      withServer(
        new Map([
          ...initialFiles(),
          [
            `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`,
            '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>'
          ]
        ])
      )(
        Effect.fn('Test.localSetType')(function* (server) {
          yield* start(server);
          yield* open(
            server.client,
            componentUri,
            '<aura:component><c:Numeric><aura:set attribute="count" value="1.5"/></c:Numeric></aura:component>'
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            diagnostics: [expect.objectContaining({ source: 'Aura', severity: 1 })]
          });
        })
      )
    ));

  it('revalidates unchanged open consumers when an open declaration changes Integer -> String -> Integer', () =>
    Effect.runPromise(
      withServer(
        new Map([
          ...initialFiles(),
          [
            `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`,
            '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>'
          ]
        ])
      )(
        Effect.fn('Test.consumerTypeInvalidation')(function* (server) {
          yield* start(server);
          const declaration = `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`;
          yield* open(server.client, componentUri, '<c:Numeric count="plain text"/>');
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            uri: componentUri,
            version: 1,
            diagnostics: [expect.anything()]
          });
          yield* open(
            server.client,
            declaration,
            '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>'
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri: declaration });
          yield* Effect.forEach(
            ['String', 'Integer'],
            Effect.fn('Test.changeDeclarationType')(function* (type, index) {
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri: declaration, version: index + 2 },
                  contentChanges: [
                    { text: `<aura:component><aura:attribute name="count" type="${type}"/></aura:component>` }
                  ]
                })
              );
              const consumer = yield* Queue.take(server.diagnostics).pipe(
                Effect.repeat({ until: params => params.uri === componentUri })
              );
              expect(consumer.version).toBe(1);
              expect(consumer.diagnostics).toHaveLength(type === 'String' ? 0 : 1);
            })
          );
        })
      )
    ));

  it('revalidates open consumers for watched closed-definition changes, deletion and namespace removal', () => {
    const declaration = `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`;
    const files = new Map([
      ...initialFiles(),
      [declaration, '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>']
    ]);
    return Effect.runPromise(
      withServer(files)(
        Effect.fn('Test.watchedConsumerInvalidation')(function* (server) {
          yield* start(server);
          yield* open(server.client, componentUri, '<c:Numeric count="plain text"/>');
          expect((yield* Queue.take(server.diagnostics)).diagnostics).toHaveLength(1);
          files.set(declaration, '<aura:component><aura:attribute name="count" type="String"/></aura:component>');
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: declaration, type: FileChangeType.Changed }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            uri: componentUri,
            version: 1,
            diagnostics: []
          });
          files.set(declaration, '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>');
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: declaration, type: FileChangeType.Changed }]
            })
          );
          expect((yield* Queue.take(server.diagnostics)).diagnostics).toHaveLength(1);
          files.delete(declaration);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: declaration, type: FileChangeType.Deleted }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            uri: componentUri,
            version: 1,
            diagnostics: []
          });
          files.set(declaration, '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>');
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: declaration, type: FileChangeType.Created }]
            })
          );
          expect((yield* Queue.take(server.diagnostics)).diagnostics).toHaveLength(1);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, {
              settings: { auraNamespaceRoots: [] }
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            uri: componentUri,
            version: 1,
            diagnostics: []
          });
        })
      )
    );
  });

  it('cancels a stale consumer batch while scoped settings await and a newer declaration event is queued', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        const runtime = yield* Effect.context();
        const declaration = `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`;
        const files = new Map([
          ...initialFiles(),
          [declaration, '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>']
        ]);
        yield* withServer(
          files,
          configuration,
          () => Effect.void,
          () => release.pipe(Deferred.await, Effect.as([]), Effect.runPromiseWith(runtime))
        )(
          Effect.fn('Test.staleConsumerBatch')(function* (server) {
            yield* start(server);
            yield* open(server.client, componentUri, '<c:Numeric count="plain text"/>');
            yield* Queue.take(server.settingsRequests);
            files.set(declaration, '<aura:component><aura:attribute name="count" type="String"/></aura:component>');
            yield* Effect.promise(() =>
              server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
                changes: [{ uri: declaration, type: FileChangeType.Changed }]
              })
            );
            // A request barrier proves the newer notification bumped the epoch before the old client response is released.
            yield* Effect.promise(() => server.client.sendRequest('test/barrier'));
            yield* Deferred.succeed(release, undefined);
            expect(yield* Queue.take(server.diagnostics)).toMatchObject({
              uri: componentUri,
              version: 1,
              diagnostics: []
            });
          })
        );
      })
    ));

  it.each(['open', 'rapid-edit', 'save', 'close', 'watched-delete', 'component-reversal'] as const)(
    'does not strand consumer diagnostics when %s occurs during a declaration revalidation response',
    action =>
      Effect.runPromise(
        Effect.gen(function* () {
          const release = yield* Deferred.make<void>();
          const waiting = yield* Deferred.make<void>();
          const hold = yield* Ref.make(false);
          const runtime = yield* Effect.context();
          const declaration = `${namespaceRoot}/main/default/aura/Numeric/Numeric.cmp`;
          const design = componentUri.replace('.cmp', '.design');
          const integer = '<aura:component><aura:attribute name="count" type="Integer"/></aura:component>';
          const files = new Map([...initialFiles(), [declaration, integer]]);
          yield* withServer(
            files,
            configuration,
            () => Effect.void,
            items =>
              hold.pipe(
                Ref.get,
                Effect.flatMap(block =>
                  block && items.some(item => item.scopeUri === componentUri)
                    ? Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.as([]))
                    : Effect.succeed([])
                ),
                Effect.runPromiseWith(runtime)
              )
          )(
            Effect.fn('Test.unrelatedDocumentDuringTypeBatch')(function* (server) {
              yield* start(server);
              yield* open(server.client, componentUri, '<c:Numeric count="plain text"/>');
              expect((yield* Queue.take(server.diagnostics)).diagnostics).toHaveLength(1);
              yield* open(server.client, declaration, integer);
              expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri: declaration });
              if (action !== 'open') {
                yield* open(server.client, design, '<design:component/>');
                expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri: design });
              }
              yield* Ref.set(hold, true);
              yield* Effect.promise(() =>
                server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                  textDocument: { uri: declaration, version: 2 },
                  contentChanges: [{ text: integer.replace('Integer', 'String') }]
                })
              );
              yield* Deferred.await(waiting);
              if (action === 'open') yield* open(server.client, design, '<design:component/>');
              if (action === 'rapid-edit')
                yield* Effect.forEach([2, 3, 4, 5, 6, 7, 8], version =>
                  Effect.promise(() =>
                    server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                      textDocument: { uri: design, version },
                      contentChanges: [{ text: `<design:component description="${version}"/>` }]
                    })
                  )
                );
              if (action === 'save')
                yield* Effect.promise(() =>
                  server.client.sendNotification('textDocument/didSave', { textDocument: { uri: design } })
                );
              if (action === 'close')
                yield* Effect.promise(() =>
                  server.client.sendNotification(DidCloseTextDocumentNotification.type, {
                    textDocument: { uri: design }
                  })
                );
              if (action === 'watched-delete')
                yield* Effect.promise(() =>
                  server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
                    changes: [{ uri: design, type: FileChangeType.Deleted }]
                  })
                );
              if (action === 'component-reversal')
                yield* Effect.promise(() =>
                  server.client.sendNotification(DidChangeTextDocumentNotification.type, {
                    textDocument: { uri: declaration, version: 3 },
                    contentChanges: [{ text: integer }]
                  })
                );
              yield* Effect.promise(() => server.client.sendRequest('test/barrier'));
              yield* Ref.set(hold, false);
              yield* Deferred.succeed(release, undefined);
              if (action === 'component-reversal') {
                const staleClear = yield* Ref.make(false);
                yield* Queue.take(server.diagnostics).pipe(
                  Effect.tap(params =>
                    params.uri === componentUri && params.diagnostics.length === 0
                      ? Ref.set(staleClear, true)
                      : Effect.void
                  ),
                  Effect.repeat({ until: params => params.uri === declaration && params.version === 3 })
                );
                expect(yield* Ref.get(staleClear)).toBe(false);
              } else {
                expect(
                  yield* Queue.take(server.diagnostics).pipe(
                    Effect.repeat({ until: params => params.uri === componentUri })
                  )
                ).toMatchObject({ uri: componentUri, version: 1, diagnostics: [] });
              }
            })
          );
        })
      )
  );

  it('validates native HTML CSS with UTF16/CRLF ranges, not component style attributes, entities, or Aura bindings', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.cssDiagnostics')(function* (server) {
          yield* start(server);
          const uri = componentUri.replace('.cmp', '.design');
          const text =
            '<aura:component>😀\r\n<div style="color red"/><lightning:formattedNumber style="currency"/><div style="color: red"/><div style="color: {!v.color}"/><div style="color: &quot;red&quot;"/></aura:component>';
          const doc = TextDocument.create(uri, 'aura', 1, text);
          yield* open(server.client, uri, text);
          const published = yield* Queue.take(server.diagnostics);
          expect(published.diagnostics).toHaveLength(1);
          expect(published.diagnostics[0]).toMatchObject({
            source: 'Aura CSS',
            severity: 1,
            range: { start: doc.positionAt(text.indexOf('red"')), end: doc.positionAt(text.indexOf('red"') + 3) }
          });
          const hover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri },
              position: doc.positionAt(text.indexOf('style="currency"') + 2)
            })
          );
          const hoverText = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover);
          expect(hoverText).toContain('Allowed values:');
          expect(hoverText).toContain('decimal');
          expect(hoverText).toContain('currency');
          expect(hoverText).not.toContain('CSS property');
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeTextDocumentNotification.type, {
              textDocument: { uri, version: 2 },
              contentChanges: [{ text: '<aura:component><style>div { color red; }</style></aura:component>' }]
            })
          );
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({
            version: 2,
            diagnostics: [expect.objectContaining({ source: 'Aura CSS', severity: 1 })]
          });
        })
      )
    ));

  it('preserves native HTML formatting, outlines, folding, highlights and selections for aura documents', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.htmlFeatures')(function* (server) {
          const initialized = yield* start(server);
          expect(initialized).toMatchObject({
            capabilities: {
              documentFormattingProvider: true,
              documentSymbolProvider: true,
              foldingRangeProvider: true,
              documentHighlightProvider: true,
              selectionRangeProvider: true
            }
          });
          const uri = componentUri.replace('.cmp', '.design');
          const text =
            '<aura:component>\n<div>\n<lightning:formattedNumber style="currency" value="{!v.amount}"/>\n</div>\n</aura:component>';
          yield* open(server.client, uri, text);
          const edits = yield* Effect.promise(() =>
            server.client.sendRequest(DocumentFormattingRequest.type, {
              textDocument: { uri },
              options: { tabSize: 2, insertSpaces: true }
            })
          );
          expect(edits).toEqual([
            expect.objectContaining({ newText: expect.stringContaining('style="currency" value="{!v.amount}"') })
          ]);
          const symbols = yield* Effect.promise(() =>
            server.client.sendRequest(DocumentSymbolRequest.type, { textDocument: { uri } })
          );
          expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(symbols)).toContain(
            'lightning:formattedNumber'
          );
          const folds = yield* Effect.promise(() =>
            server.client.sendRequest(FoldingRangeRequest.type, { textDocument: { uri } })
          );
          expect(folds).toContainEqual(expect.objectContaining({ startLine: 0, endLine: 3 }));
          const highlights = yield* Effect.promise(() =>
            server.client.sendRequest(DocumentHighlightRequest.type, {
              textDocument: { uri },
              position: { line: 1, character: 2 }
            })
          );
          expect(highlights).toHaveLength(2);
          const selections = yield* Effect.promise(() =>
            server.client.sendRequest(SelectionRangeRequest.type, {
              textDocument: { uri },
              positions: [{ line: 2, character: 10 }]
            })
          );
          expect(selections).toHaveLength(1);
          expect([...(yield* Queue.clear(server.settingsRequests))]).toEqual([]);
          const linkUri = 'vscode-remote://remote/project/components/Test/Test.auradoc';
          yield* open(server.client, linkUri, '<a href="../Other/Other.cmp#example">Example</a>');
          const links = yield* Effect.promise(() =>
            server.client.sendRequest(DocumentLinkRequest.type, { textDocument: { uri: linkUri } })
          );
          expect(links).toContainEqual(
            expect.objectContaining({ target: 'vscode-remote://remote/project/components/Other/Other.cmp#example' })
          );
        })
      )
    ));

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
            expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(tag.attributes)).not.toContain(
              '"documentation":""'
            );
            expect(list).not.toContain('"type":""');
            expect(list).not.toContain('"_id":"Option"');
            expect(yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(list)).toContainEqual([
              'c:Hello',
              expect.objectContaining({ attributes: tag.attributes })
            ]);
          })
        );
      })
    ));

  it('coalesces watched-file bursts before and during a scan', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.coalesceWatchedScans')(function* (server) {
          yield* start(server);
          const scans = yield* Queue.unbounded<void>();
          const release = yield* Deferred.make<void>();
          const runtime = yield* Effect.context();
          server.client.onRequest('workspace/findFiles', () =>
            Queue.offer(scans, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as({ uris: [componentUri] }),
              Effect.runPromiseWith(runtime)
            )
          );
          const burst = Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: componentUri, type: FileChangeType.Changed }]
            })
          ).pipe(Effect.repeat({ times: 9 }));
          yield* burst;
          yield* Queue.take(scans);
          yield* burst;
          yield* Effect.promise(() => server.client.sendRequest('test/barrier'));
          yield* Deferred.succeed(release, undefined);
          yield* Queue.take(scans);
          expect(yield* Queue.take(scans).pipe(Effect.timeoutOption('250 millis'))).toEqual(Option.none());
        })
      )
    ));

  it('reports ready after a watched-file refresh recovers from a failed initial scan', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.recoverInitialScan')(function* (server) {
          server.client.onRequest('workspace/findFiles', () => ({ error: 'Initial scan failed' }));
          yield* server.initialize;
          yield* Effect.promise(() => server.client.sendNotification(InitializedNotification.type, {}));
          expect(yield* Queue.take(server.warnings)).toContain('Initial scan failed');
          expect(yield* Deferred.isDone(server.ready)).toBe(false);

          server.client.onRequest('workspace/findFiles', () => ({ uris: [componentUri] }));
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWatchedFilesNotification.type, {
              changes: [{ uri: componentUri, type: FileChangeType.Changed }]
            })
          );
          expect(yield* Queue.take(server.tags)).toMatchObject({ name: 'c:Hello' });
          const list = yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'));
          expect(list).toContain('c:Hello');
          yield* Deferred.await(server.ready);
        })
      )
    ));

  it('indexes before ready and queues requests made during startup', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* withServer(initialFiles(), configuration, uri =>
          uri === componentUri
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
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
            expect(yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(list)).toContainEqual([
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
          expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(hover)).toContain('button');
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
          expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(customHover)).toContain(
            'Custom documentation'
          );
          const attributeHover = yield* Effect.promise(() =>
            server.client.sendRequest(HoverRequest.type, {
              textDocument: { uri: queryUri },
              position: { line: 0, character: 11 }
            })
          );
          expect(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(attributeHover)).toContain(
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

  it('preserves the last indexed tag without rescanning when close-time stat fails, but removes missing files', () =>
    Effect.runPromise(
      withServer()(
        Effect.fn('Test.closeStatFailure')(function* (server) {
          yield* start(server);
          const openEdited = () => open(server.client, componentUri, markup.replaceAll('title', 'unsaved'));
          const close = () =>
            Effect.promise(() =>
              server.client.sendNotification(DidCloseTextDocumentNotification.type, {
                textDocument: { uri: componentUri }
              })
            );
          yield* openEdited();
          expect(yield* Queue.take(server.tags)).toMatchObject({ attributes: [{ name: 'unsaved' }] });
          yield* Queue.take(server.diagnostics);
          yield* Queue.clear(server.workspaceRequestUris);
          server.client.onRequest('workspace/stat', () => ({ error: 'Permission denied', errorCode: 'NoPermissions' }));
          yield* close();
          expect(yield* Queue.take(server.diagnostics)).toMatchObject({ uri: componentUri, diagnostics: [] });
          expect([...(yield* Queue.clear(server.warnings))]).toEqual([`${componentUri}: Permission denied`]);
          expect([...(yield* Queue.clear(server.workspaceRequestUris))]).toEqual([]);
          expect([...(yield* Queue.clear(server.tags))]).toEqual([]);
          expect([...(yield* Queue.clear(server.deleted))]).toEqual([]);
          const list = yield* Effect.promise(() => server.client.sendRequest<string>('salesforce/listComponents'));
          expect(yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(list)).toContainEqual([
            'c:Hello',
            expect.objectContaining({ attributes: [expect.objectContaining({ name: 'unsaved' })] })
          ]);

          yield* openEdited();
          yield* Queue.take(server.diagnostics);
          server.client.onRequest('workspace/stat', () => ({ error: 'File not found', errorCode: 'FileNotFound' }));
          yield* close();
          expect(yield* Queue.take(server.deleted)).toBe('c:Hello');
        })
      )
    ));

  it('finds new roots and internal namespace components across remote workspaces', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const files = new Map<string, string>();
        const secondRoot = 'vscode-remote://other/workspace';
        yield* withServer(files, {
          auraNamespaceRoots: [
            ...configuration.auraNamespaceRoots,
            { uri: `${secondRoot}/module/components/company`, namespace: 'company' }
          ]
        })(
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
      withServer(initialFiles(), { auraNamespaceRoots: [] })(
        Effect.fn('Test.workspaceFolders')(function* (server) {
          yield* start(server);
          const folder = { uri: root, name: 'project' };
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeWorkspaceFoldersNotification.type, {
              event: { added: [folder], removed: [] }
            })
          );
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: configuration })
          );
          expect(yield* Queue.take(server.tags)).toMatchObject({ name: 'c:Hello' });
          yield* open(server.client, componentUri, markup);
          yield* Queue.take(server.tags);
          yield* Effect.promise(() =>
            server.client.sendNotification(DidChangeConfigurationNotification.type, {
              settings: { auraNamespaceRoots: [] }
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
        yield* withServer(files, configuration, uri =>
          uri === componentUri
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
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
            expect(yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(list)).toContainEqual([
              'c:Unsaved',
              expect.objectContaining({ name: 'c:Unsaved' })
            ]);
            expect(yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(list)).toContainEqual([
              'c:Hello',
              expect.objectContaining({ attributes: [expect.objectContaining({ name: 'unsaved' })] })
            ]);
          })
        );
      })
    ));
});
