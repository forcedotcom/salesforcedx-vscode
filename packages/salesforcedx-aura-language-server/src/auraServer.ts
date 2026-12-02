/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  WORKSPACE_READ_FILE_REQUEST as readFileRequest,
  WORKSPACE_FIND_FILES_REQUEST as findFilesRequest,
  WORKSPACE_STAT_REQUEST as statRequest
} from '@salesforce/salesforcedx-lightning-lsp-common/lspCustomRequests';
import * as Array from 'effect/Array';
import * as Cause from 'effect/Cause';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as HashMap from 'effect/HashMap';
import * as HashSet from 'effect/HashSet';
import * as Iterable from 'effect/Iterable';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Option from 'effect/Option';
import { hasProperty, isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Runtime from 'effect/Runtime';
import * as Schema from 'effect/Schema';
import {
  getLanguageService,
  getDefaultHTMLDataProvider,
  TokenType,
  type Node,
  type IHTMLDataProvider
} from 'vscode-html-languageservice';
import {
  TextDocuments,
  TextDocumentSyncKind,
  ResponseError,
  LSPErrorCodes,
  type Connection,
  type InitializeResult,
  type DocumentFormattingParams,
  type DocumentRangeFormattingParams,
  type Location,
  type CancellationToken
} from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI, Utils } from 'vscode-uri';
import { attributeCatalog } from './attributeCatalog';
import { decodeAttributeInfo, decodeTagInfo, tagDocumentation, type TagInfo } from './attributeInfo';
import { attributeValueDocumentation, declaredAttributeLiteralRule } from './attributeValueSchemas';
import {
  auraReferenceAt,
  containsUri,
  customTagForReference,
  markupNodes,
  resolveMarkupLink,
  type CustomTag
} from './auraReferences';
import { AuraMarkupConfigurationSchema } from './configuration';
import { cssInMarkup } from './cssInMarkup';
import { HTML_AUTO_INSERT_REQUEST, type HtmlAutoInsertParams } from './htmlAutoInsert';
import { auraAttributeValues, markupDiagnostics } from './markupDiagnostics';
import { decodeMarkupSettings, defaultMarkupSettings } from './markupSettings';
import system from './resources/transformed-aura-system.json';

class WorkspaceReadError extends Schema.TaggedError<WorkspaceReadError>()('WorkspaceReadError', {
  message: Schema.String,
  uri: Schema.String
}) {}
const WorkspaceReadFileResultSchema = Schema.Struct({
  content: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  errorCode: Schema.optional(Schema.String)
});
const WorkspaceFindFilesResultSchema = Schema.Struct({
  uris: Schema.String.pipe(Schema.Array, Schema.optional),
  error: Schema.optional(Schema.String)
});
const WorkspaceStatResultSchema = Schema.Struct({
  stat: Schema.optional(Schema.Struct({ type: Schema.Literal('file', 'directory'), exists: Schema.Boolean })),
  error: Schema.optional(Schema.String),
  errorCode: Schema.optional(Schema.String)
});
const unquote = (value: string | null | undefined): string => (value ?? '').replaceAll(/^['"]|['"]$/g, '');
const auraAttributeNameLocation =
  (html: ReturnType<typeof getLanguageService>) =>
  (doc: TextDocument) =>
  (node: Node): Location | undefined => {
    const scanner = html.createScanner(doc.getText(), node.start);
    const scan = (attributeName?: string): Location | undefined => {
      const token = scanner.scan();
      if (token === TokenType.EOS || token === TokenType.StartTagClose || token === TokenType.StartTagSelfClose) return;
      if (token === TokenType.AttributeName) return scan(scanner.getTokenText());
      if (token === TokenType.AttributeValue && attributeName === 'name') {
        const text = scanner.getTokenText();
        const start = scanner.getTokenOffset() + (/^['"]/.test(text) ? 1 : 0);
        return {
          uri: doc.uri,
          range: { start: doc.positionAt(start), end: doc.positionAt(start + unquote(text).length) }
        };
      }
      return scan(attributeName);
    };
    return scan();
  };
const componentMarkupFile = (uri: string): boolean => /\.(cmp|app|evt|intf)$/i.test(URI.parse(uri).path);
const markupFile = (uri: string): boolean => /\.(cmp|app|evt|intf|design|auradoc|tokens)$/i.test(URI.parse(uri).path);
const staticTags = attributeCatalog;
const builtinTags = HashMap.fromIterable<string, TagInfo>(
  Object.entries(staticTags).map(([name, tag]) => [
    name,
    decodeTagInfo({
      name,
      namespace: name.split(':')[0],
      type: Object.hasOwn(system, name) ? 'SYSTEM' : 'STANDARD',
      lwc: false,
      documentation: tag.description,
      attributes: tag.attributes.map(attribute =>
        decodeAttributeInfo({
          name: attribute.name,
          type: attribute.type,
          documentation: attributeValueDocumentation(name, attribute.name) ?? attribute.description
        })
      )
    })
  ])
);

class AuraMarkupServer extends Effect.Service<AuraMarkupServer>()(
  '@salesforce/salesforcedx-aura-language-server/auraServer/AuraMarkupServer',
  {
    scoped: (connection: Connection) =>
      Effect.gen(function* () {
        const effectRuntime = yield* Effect.runtime();
        const runSync = Runtime.runSync(effectRuntime);
        const runFork = Runtime.runFork(effectRuntime);
        const runPromiseExit = Runtime.runPromiseExit(effectRuntime);
        // The native LSP SDK owns open-document state/listener lifecycle. Index state
        // below is Effect-owned; no parallel cache mirrors TextDocuments' open text.
        const documents = new TextDocuments(TextDocument);
        const html = getLanguageService();
        const scopedSettingsSupported = yield* Ref.make(false);
        const publishedDiagnostics = yield* Ref.make(HashMap.empty<string, string>());
        const markupIndex = yield* Ref.make({
          customTagsByUri: HashMap.empty<string, CustomTag>(),
          workspaceDocumentsByUri: HashMap.empty<string, TextDocument>(),
          generations: HashMap.empty<string, number>(),
          configuration: AuraMarkupConfigurationSchema.make({ auraNamespaceRoots: [] }),
          revision: 0
        });
        const readIndex = Ref.get(markupIndex);
        const allTags = (customTagsByUri: HashMap.HashMap<string, CustomTag>) =>
          HashMap.union(
            builtinTags,
            HashMap.fromIterable(
              Array.fromIterable(HashMap.values(customTagsByUri)).map(tag => [tag.name, tag] as const)
            )
          );
        const ready = yield* Deferred.make<void, WorkspaceReadError>();
        const scope = yield* Effect.scope;
        const serial = yield* Effect.makeSemaphore(1);
        const request = Effect.fn('Aura.workspaceRequest')(function* (method: string, params: unknown) {
          return yield* Effect.tryPromise({
            try: signal =>
              connection.sendRequest<unknown>(method, params, {
                get isCancellationRequested() {
                  return signal.aborted;
                },
                onCancellationRequested: callback => {
                  const cancel = (): void => callback(undefined);
                  signal.addEventListener('abort', cancel);
                  return { dispose: () => signal.removeEventListener('abort', cancel) };
                }
              }),
            catch: cause => new WorkspaceReadError({ uri: JSON.stringify(params), message: String(cause) })
          });
        });
        const read = Effect.fn('Aura.read')(function* (uri: string) {
          const result = yield* request(readFileRequest, { uri: URI.parse(uri).toJSON() }).pipe(
            Effect.flatMap(Schema.decodeUnknown(WorkspaceReadFileResultSchema)),
            Effect.mapError(cause => new WorkspaceReadError({ uri, message: String(cause) }))
          );
          if (isNotUndefined(result.error) || isUndefined(result.content)) {
            return yield* new WorkspaceReadError({ uri, message: result.error ?? 'File unavailable' });
          }
          return result.content;
        });
        const find = Effect.fn('Aura.find')(function* (baseFolderUri: string, pattern: string) {
          const result = yield* request(findFilesRequest, { baseFolderUri, pattern }).pipe(
            Effect.flatMap(Schema.decodeUnknown(WorkspaceFindFilesResultSchema)),
            Effect.mapError(cause => new WorkspaceReadError({ uri: baseFolderUri, message: String(cause) }))
          );
          if (isNotUndefined(result.error))
            return yield* new WorkspaceReadError({ uri: baseFolderUri, message: result.error });
          return result.uris ?? [];
        });
        const stat = Effect.fn('Aura.stat')(function* (uri: string) {
          const result = yield* request(statRequest, { uri: URI.parse(uri).toJSON() }).pipe(
            Effect.flatMap(Schema.decodeUnknown(WorkspaceStatResultSchema)),
            Effect.mapError(cause => new WorkspaceReadError({ uri, message: String(cause) }))
          );
          if (isNotUndefined(result.error)) {
            if (result.errorCode === 'FileNotFound') return undefined;
            return yield* new WorkspaceReadError({ uri, message: result.error });
          }
          return result.stat;
        });
        const report = (error: WorkspaceReadError) =>
          Effect.sync(() => connection.console.warn(`${error.uri}: ${error.message}`));
        const documentSettings = Effect.fn('Aura.documentSettings')(function* (uri: string) {
          if (!(yield* Ref.get(scopedSettingsSupported))) return defaultMarkupSettings;
          return yield* request('workspace/configuration', {
            items: [
              { scopeUri: uri, section: 'html.format' },
              { scopeUri: uri, section: 'html.validate.styles' },
              { scopeUri: uri, section: 'css.validate' }
            ]
          }).pipe(
            Effect.flatMap(decodeMarkupSettings),
            Effect.mapError(cause => new WorkspaceReadError({ uri, message: String(cause) })),
            Effect.catchTag('WorkspaceReadError', error => report(error).pipe(Effect.as(defaultMarkupSettings)))
          );
        });
        const getOpenOrWorkspaceDocument =
          (workspaceDocumentsByUri: HashMap.HashMap<string, TextDocument>) =>
          (uri: string): TextDocument | undefined =>
            documents.get(uri) ?? HashMap.get(workspaceDocumentsByUri, uri).pipe(Option.getOrUndefined);
        const auraTagNameForUri =
          (workspace: { configuration: typeof AuraMarkupConfigurationSchema.Type }) =>
          (uri: string): string | undefined => {
            const target = URI.parse(uri);
            const root = workspace.configuration.auraNamespaceRoots
              .filter(item => containsUri(item.uri)(uri))
              .toSorted((a, b) => b.uri.length - a.uri.length)[0];
            if (isUndefined(root)) return;
            const directory = Utils.dirname(target);
            return Utils.basename(target).replace(/\.[^.]+$/, '') === Utils.basename(directory)
              ? `${root.namespace}:${Utils.basename(directory)}`
              : undefined;
          };
        const configuredTags = (snapshot: Effect.Effect.Success<typeof readIndex>) =>
          snapshot.customTagsByUri.pipe(HashMap.filter(tag => auraTagNameForUri(snapshot)(tag.file) === tag.name));
        const removeCustomTag = Effect.fn('Aura.removeCustomTag')(function* (uri: string) {
          const previous = yield* Ref.modify(markupIndex, value => [
            HashMap.get(value.customTagsByUri, uri),
            { ...value, customTagsByUri: HashMap.remove(value.customTagsByUri, uri) }
          ]);
          if (Option.isNone(previous)) return;
          const remaining = HashMap.get(
            allTags((yield* Ref.get(markupIndex)).customTagsByUri),
            previous.value.name
          ).pipe(Option.getOrUndefined);
          yield* Effect.promise(() =>
            isUndefined(remaining)
              ? connection.sendNotification('salesforce/tagDeleted', previous.value.name)
              : connection.sendNotification('salesforce/tagAdded', { taginfo: remaining })
          );
        });
        const updateCustomTagFromDocument = Effect.fn('Aura.updateCustomTagFromDocument')(function* (uri: string) {
          const snapshot = yield* Ref.get(markupIndex);
          const name = auraTagNameForUri(snapshot)(uri);
          const doc = getOpenOrWorkspaceDocument(snapshot.workspaceDocumentsByUri)(uri);
          if (isUndefined(name) || isUndefined(doc)) {
            return yield* removeCustomTag(uri);
          }
          const all = markupNodes(html.parseHTMLDocument(doc).roots);
          const root = all[0];
          const scanner = html.createScanner(doc.getText(), root?.start ?? 0);
          const rootNameLocation = (): Location => {
            const token = scanner.scan();
            return token === TokenType.StartTag || token === TokenType.EOS
              ? {
                  uri,
                  range: { start: doc.positionAt(scanner.getTokenOffset()), end: doc.positionAt(scanner.getTokenEnd()) }
                }
              : rootNameLocation();
          };
          const tag: CustomTag = {
            name,
            namespace: name.split(':')[0],
            file: uri,
            definition: rootNameLocation(),
            rootTag: root?.tag,
            type: 'CUSTOM',
            lwc: false,
            documentation: unquote(root?.attributes?.description) || undefined,
            attributes: all
              .filter(
                node =>
                  node.tag === 'aura:attribute' && node.parent === root && unquote(node.attributes?.name).length > 0
              )
              .map(node =>
                decodeAttributeInfo({
                  name: unquote(node.attributes?.name),
                  type: unquote(node.attributes?.type),
                  documentation: [
                    unquote(node.attributes?.description),
                    declaredAttributeLiteralRule(unquote(node.attributes?.type))(name, unquote(node.attributes?.name))
                      ?.documentation
                  ]
                    .filter(Schema.is(Schema.NonEmptyString))
                    .join('\n\n'),
                  location: auraAttributeNameLocation(html)(doc)(node)
                })
              )
          };
          yield* Ref.update(markupIndex, value => ({
            ...value,
            customTagsByUri: HashMap.set(value.customTagsByUri, uri, tag)
          }));
          yield* Effect.promise(() => connection.sendNotification('salesforce/tagAdded', { taginfo: tag }));
        });
        const load = Effect.fn('Aura.load')(function* (uri: string) {
          const snapshot = yield* Ref.get(markupIndex);
          const generation = HashMap.get(snapshot.generations, uri).pipe(Option.getOrElse(() => 0));
          const content = yield* read(uri).pipe(Effect.tapError(report), Effect.option);
          const loaded = yield* Ref.modify(markupIndex, value => {
            if (
              snapshot.revision !== value.revision ||
              generation !== HashMap.get(value.generations, uri).pipe(Option.getOrElse(() => 0))
            )
              return [false, value];
            // Compare generation and commit atomically across concurrent loads/events.
            // Discovery, not an unsuccessful read, is authoritative about deletion.
            return [
              true,
              Option.isSome(content)
                ? {
                    ...value,
                    workspaceDocumentsByUri: HashMap.set(
                      value.workspaceDocumentsByUri,
                      uri,
                      TextDocument.create(uri, 'html', 0, content.value)
                    )
                  }
                : value
            ];
          });
          if (!loaded) return;
          yield* updateCustomTagFromDocument(uri);
        });
        const reloadClosedMarkupDocument = Effect.fn('Aura.reloadClosedMarkupDocument')(function* (uri: string) {
          if (isUndefined(auraTagNameForUri(yield* readIndex)(uri))) return yield* removeCustomTag(uri);
          const file = yield* stat(uri).pipe(Effect.option);
          if (Option.isNone(file)) return yield* refresh;
          if (file.value?.exists === true && file.value.type === 'file') {
            yield* load(uri);
          } else {
            yield* Ref.update(markupIndex, value => ({
              ...value,
              workspaceDocumentsByUri: HashMap.remove(value.workspaceDocumentsByUri, uri)
            }));
            yield* updateCustomTagFromDocument(uri);
          }
        });
        const index = Effect.fn('Aura.index')(function* () {
          const { revision, configuration } = yield* Ref.get(markupIndex);
          const discovered = yield* Effect.forEach(
            configuration.auraNamespaceRoots,
            Effect.fn('Aura.indexRoot')(function* (root) {
              return (yield* find(root.uri, '**/*.{cmp,app,evt,intf}')).filter(containsUri(root.uri));
            })
          );
          if ((yield* Ref.get(markupIndex)).revision !== revision) return false;
          const found = HashSet.fromIterable(discovered.flat());
          yield* Effect.forEach(
            Iterable.filter(
              HashMap.keys((yield* Ref.get(markupIndex)).workspaceDocumentsByUri),
              uri => !HashSet.has(found, uri)
            ),
            Effect.fn('Aura.removeFile')(function* (uri) {
              yield* Ref.update(markupIndex, value => ({
                ...value,
                workspaceDocumentsByUri: HashMap.remove(value.workspaceDocumentsByUri, uri)
              }));
              yield* removeCustomTag(uri);
            }),
            { discard: true }
          );
          yield* Effect.forEach(found, load, { concurrency: 8, discard: true });
          const snapshot = yield* Ref.get(markupIndex);
          yield* Effect.forEach(
            Iterable.filter(HashMap.keys(snapshot.customTagsByUri), uri =>
              isUndefined(auraTagNameForUri(snapshot)(uri))
            ),
            removeCustomTag,
            { discard: true }
          );
          yield* Effect.forEach(
            documents
              .all()
              .filter(
                document =>
                  componentMarkupFile(document.uri) &&
                  !HashSet.has(found, document.uri) &&
                  isNotUndefined(auraTagNameForUri(snapshot)(document.uri))
              ),
            document => updateCustomTagFromDocument(document.uri),
            { discard: true }
          );
          return (yield* Ref.get(markupIndex)).revision === revision;
        });
        const refresh = index().pipe(
          Effect.repeat({ until: settled => settled }),
          Effect.zipRight(Effect.suspend(() => revalidateOpenDiagnostics()))
        );
        const tagsForDocument = (snapshot: Effect.Effect.Success<typeof readIndex>) => (uri: string) => {
          const tags = configuredTags(snapshot).pipe(HashMap.values, Array.fromIterable);
          return HashMap.union(
            builtinTags,
            HashMap.fromIterable(
              Object.entries(Array.groupBy(tags, tag => tag.name)).flatMap(([name, matchingTags]) => {
                const selected = customTagForReference(snapshot.configuration.auraNamespaceRoots)(
                  matchingTags,
                  uri,
                  name,
                  false
                );
                return isUndefined(selected) ? [] : [[selected.name, selected] as const];
              })
            )
          );
        };
        const setDocumentData =
          (snapshot: Effect.Effect.Success<typeof readIndex>) =>
          (doc: TextDocument): void => {
            const tags = tagsForDocument(snapshot)(doc.uri);
            const provider: IHTMLDataProvider = {
              getId: () => 'aura',
              isApplicable: () => true,
              provideTags: () =>
                // Native HTML callbacks share one immutable, document-specific namespace snapshot.
                [...tags].map(([name, tag]) => ({
                  name,
                  description: tagDocumentation(tag),
                  attributes: tag.attributes.map(attribute => ({
                    name: attribute.name,
                    description: isUndefined(attribute.type)
                      ? attribute.documentation
                      : [`*${attribute.type}*`, attribute.documentation].filter(isNotUndefined).join(' ')
                  }))
                })),
              provideAttributes: tag =>
                provider.provideTags().find(item => item.name.toLowerCase() === tag.toLowerCase())?.attributes ?? [],
              provideValues: (tag, attribute) => {
                const values = auraAttributeValues(tag, attribute);
                return values.length > 0
                  ? values
                  : HashMap.get(tags, tag).pipe(
                      Option.flatMap(info =>
                        Option.fromNullable(info.attributes.find(item => item.name === attribute)?.type)
                      ),
                      Option.flatMap(type => Option.fromNullable(declaredAttributeLiteralRule(type)(tag, attribute))),
                      Option.map(rule => rule.values.map(name => ({ name }))),
                      Option.getOrElse(() => [])
                    );
              }
            };
            // Aura attributes (e.g. title) must win over HTML global attributes with the same name.
            html.setDataProviders(false, [provider, getDefaultHTMLDataProvider()]);
          };
        const run =
          (token?: CancellationToken) =>
          <A>(effect: Effect.Effect<A, WorkspaceReadError>): Promise<A> => {
            const fiber = effect.pipe(Effect.forkIn(scope), runSync);
            const cancel = token?.onCancellationRequested(() => fiber.pipe(Fiber.interrupt, runFork));
            if (token?.isCancellationRequested === true) fiber.pipe(Fiber.interrupt, runFork);
            return Fiber.join(fiber)
              .pipe(runPromiseExit)
              .then(
                Exit.match({
                  onSuccess: value => value,
                  onFailure: cause =>
                    Promise.reject(
                      new ResponseError(
                        Cause.isInterruptedOnly(cause) ? LSPErrorCodes.RequestCancelled : LSPErrorCodes.RequestFailed,
                        Cause.isInterruptedOnly(cause) ? 'Aura request cancelled' : Cause.pretty(cause)
                      )
                    )
                })
              )
              .finally(() => cancel?.dispose());
          };
        const scheduleServerUpdate = (effect: Effect.Effect<void, WorkspaceReadError>): void => {
          effect.pipe(
            serial.withPermits(1),
            Effect.catchTag('WorkspaceReadError', report),
            Effect.forkIn(scope),
            runSync
          );
        };
        const configure = (settings: unknown) =>
          Schema.decodeUnknown(AuraMarkupConfigurationSchema)(settings).pipe(
            Effect.mapError(cause => new WorkspaceReadError({ uri: 'Aura configuration', message: String(cause) })),
            Effect.flatMap(configuration =>
              Ref.update(markupIndex, value => ({ ...value, configuration, revision: value.revision + 1 }))
            )
          );
        connection.onInitialize(params => {
          runSync(Ref.set(scopedSettingsSupported, params.capabilities.workspace?.configuration === true));
          return (
            isUndefined(params.initializationOptions) ? Effect.void : configure(params.initializationOptions)
          ).pipe(
            Effect.tapError(error => report(error).pipe(Effect.zipRight(Deferred.fail(ready, error)))),
            Effect.as({
              capabilities: {
                textDocumentSync: TextDocumentSyncKind.Full,
                completionProvider: { triggerCharacters: ['.', ':', '<', '"', '=', '/', '>'] },
                hoverProvider: true,
                definitionProvider: true,
                documentFormattingProvider: true,
                documentRangeFormattingProvider: true,
                documentSymbolProvider: true,
                foldingRangeProvider: true,
                documentHighlightProvider: true,
                documentLinkProvider: { resolveProvider: false },
                selectionRangeProvider: true,
                workspace: { workspaceFolders: { supported: true, changeNotifications: false } }
              }
            } satisfies InitializeResult),
            run()
          );
        });
        connection.onInitialized(() =>
          scheduleServerUpdate(
            Effect.promise(() => connection.sendNotification('salesforce/indexingStarted')).pipe(
              Effect.zipRight(Effect.promise(() => connection.sendNotification('salesforce/tagsCleared'))),
              Effect.zipRight(
                Effect.forEach(
                  HashMap.values(builtinTags),
                  taginfo => Effect.promise(() => connection.sendNotification('salesforce/tagAdded', { taginfo })),
                  { discard: true }
                )
              ),
              Effect.zipRight(refresh),
              Effect.tap(() => Effect.promise(() => connection.sendNotification('salesforce/indexingEnded'))),
              Effect.exit,
              Effect.flatMap(exit => Deferred.done(ready, exit).pipe(Effect.zipRight(exit))),
              Effect.zipRight(Deferred.await(ready)),
              Effect.tap(() => Effect.promise(() => connection.sendNotification('custom/auraServerReady')))
            )
          )
        );
        // This epoch belongs to the component index/validation dependencies, not every document version.
        // Non-component open/edit/close events have their own version guard and do not replace consumer batches.
        const filesChanged = (uris: readonly string[], affectsIndex = uris.some(componentMarkupFile)) =>
          Ref.update(markupIndex, value => ({
            ...value,
            revision: value.revision + (affectsIndex ? 1 : 0),
            generations: uris.reduce(
              (generations, uri) =>
                HashMap.set(generations, uri, HashMap.get(generations, uri).pipe(Option.getOrElse(() => 0)) + 1),
              value.generations
            )
          }));
        connection.onDidChangeWatchedFiles(params => {
          // Every watched event schedules a complete refresh/revalidation, including directory deletion.
          runSync(
            filesChanged(
              params.changes.map(change => change.uri),
              true
            )
          );
          scheduleServerUpdate(refresh);
        });
        connection.onDidChangeConfiguration(params => {
          // Update the revision before queued I/O completes; stale startup reads cannot commit.
          if (hasProperty(params.settings, 'auraNamespaceRoots')) {
            runSync(
              configure(params.settings).pipe(
                Effect.matchEffect({
                  onFailure: report,
                  onSuccess: () => Effect.sync(() => scheduleServerUpdate(refresh))
                })
              )
            );
            return;
          }
          scheduleServerUpdate(revalidateOpenDiagnostics());
        });
        const publishDiagnostics = (document: TextDocument, expectedRevision?: number) => {
          const version = document.version;
          return Ref.get(markupIndex).pipe(
            Effect.flatMap(({ revision }) =>
              Effect.suspend(() =>
                documents.get(document.uri) !== document || document.version !== version
                  ? Effect.void
                  : documentSettings(document.uri).pipe(
                      Effect.flatMap(settings =>
                        Ref.get(markupIndex).pipe(
                          Effect.flatMap(snapshot =>
                            Effect.suspend(() => {
                              if (
                                snapshot.revision !== (expectedRevision ?? revision) ||
                                documents.get(document.uri) !== document ||
                                document.version !== version
                              )
                                return Effect.void;
                              const tags = tagsForDocument(snapshot)(document.uri);
                              const params = {
                                uri: document.uri,
                                version,
                                diagnostics: markupFile(document.uri)
                                  ? [
                                      ...markupDiagnostics(html, (tag, attribute) =>
                                        HashMap.get(tags, tag).pipe(
                                          Option.flatMap(info =>
                                            Option.fromNullable(
                                              info.attributes.find(item => item.name === attribute)?.type
                                            )
                                          ),
                                          Option.getOrUndefined
                                        )
                                      )(document),
                                      ...(settings.cssEnabled ? cssInMarkup(html)(document) : [])
                                    ]
                                  : []
                              };
                              // LSP diagnostics contain only protocol JSON values; serialization failure is a server defect.
                              return Schema.encode(Schema.parseJson(Schema.Unknown))(params).pipe(
                                Effect.orDie,
                                Effect.flatMap(signature =>
                                  Ref.get(publishedDiagnostics).pipe(
                                    Effect.flatMap(previous =>
                                      HashMap.get(previous, document.uri).pipe(Option.contains(signature))
                                        ? Effect.void
                                        : Effect.promise(() => connection.sendDiagnostics(params)).pipe(
                                            Effect.tap(() =>
                                              documents.get(document.uri) === document && document.version === version
                                                ? Ref.update(publishedDiagnostics, cache =>
                                                    HashMap.set(cache, document.uri, signature)
                                                  )
                                                : Effect.void
                                            )
                                          )
                                    )
                                  )
                                )
                              );
                            })
                          )
                        )
                      )
                    )
              )
            )
          );
        };
        // One batch per committed definition/index update, not one batch per indexed file or completion request.
        // A newer event invalidates the entire batch while scoped settings are awaiting client responses.
        const revalidateOpenDiagnostics = Effect.fn('Aura.revalidateOpenDiagnostics')(function* () {
          const { revision } = yield* Ref.get(markupIndex);
          yield* Effect.forEach(
            documents.all().filter(document => markupFile(document.uri)),
            document => publishDiagnostics(document, revision),
            { discard: true }
          );
        });
        documents.onDidChangeContent(({ document }) => {
          runSync(filesChanged([document.uri]));
          scheduleServerUpdate(
            componentMarkupFile(document.uri)
              ? updateCustomTagFromDocument(document.uri).pipe(Effect.zipRight(revalidateOpenDiagnostics()))
              : publishDiagnostics(document)
          );
        });
        documents.onDidClose(({ document }) => {
          runSync(filesChanged([document.uri]));
          runSync(Ref.update(publishedDiagnostics, cache => HashMap.remove(cache, document.uri)));
          if (componentMarkupFile(document.uri))
            scheduleServerUpdate(
              reloadClosedMarkupDocument(document.uri).pipe(Effect.zipRight(revalidateOpenDiagnostics()))
            );
          scheduleServerUpdate(
            Effect.suspend(() =>
              isUndefined(documents.get(document.uri))
                ? Effect.promise(() => connection.sendDiagnostics({ uri: document.uri, diagnostics: [] }))
                : Effect.void
            )
          );
        });
        connection.onRequest('salesforce/listComponents', () =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot => JSON.stringify([...allTags(configuredTags(snapshot))])),
            run()
          )
        );
        connection.onRequest('salesforce/listNamespaces', () =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot =>
              JSON.stringify([
                ...HashSet.fromIterable(
                  [
                    ...Object.keys(staticTags),
                    ...configuredTags(snapshot)
                      .pipe(HashMap.values, Array.fromIterable)
                      .map(tag => tag.name)
                  ].map(name => name.split(':')[0])
                )
              ])
            ),
            run()
          )
        );
        connection.onCompletion((params, token) =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot => {
              const doc = getOpenOrWorkspaceDocument(snapshot.workspaceDocumentsByUri)(params.textDocument.uri);
              if (isUndefined(doc) || !markupFile(doc.uri)) return { items: [], isIncomplete: false };
              setDocumentData(snapshot)(doc);
              return html.doComplete(doc, params.position, html.parseHTMLDocument(doc));
            }),
            run(token)
          )
        );
        connection.onHover((params, token) =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot =>
              Option.fromNullable(
                getOpenOrWorkspaceDocument(snapshot.workspaceDocumentsByUri)(params.textDocument.uri)
              ).pipe(
                Option.filter(doc => markupFile(doc.uri)),
                Option.map(doc => {
                  setDocumentData(snapshot)(doc);
                  const reference = auraReferenceAt(html)(doc, params.position);
                  if (reference?.interface === true) {
                    const custom = customTagForReference(snapshot.configuration.auraNamespaceRoots)(
                      configuredTags(snapshot).pipe(HashMap.values, Array.fromIterable),
                      doc.uri,
                      reference.name,
                      true
                    );
                    const tag = custom ?? HashMap.get(builtinTags, reference.name).pipe(Option.getOrUndefined);
                    if (isNotUndefined(tag))
                      return {
                        contents: { kind: 'markdown' as const, value: tagDocumentation(tag) },
                        range: reference.location.range
                      };
                  }
                  return html.doHover(doc, params.position, html.parseHTMLDocument(doc));
                }),
                Option.getOrUndefined
              )
            ),
            run(token)
          )
        );
        connection.onDefinition((params, token) =>
          Deferred.await(ready).pipe(
            Effect.flatMap(
              Effect.fn('Aura.definition')(function* () {
                const snapshot = yield* Ref.get(markupIndex);
                const doc = getOpenOrWorkspaceDocument(snapshot.workspaceDocumentsByUri)(params.textDocument.uri);
                if (isUndefined(doc) || !markupFile(doc.uri)) return undefined;
                const reference = auraReferenceAt(html)(doc, params.position);
                if (isNotUndefined(reference))
                  return customTagForReference(snapshot.configuration.auraNamespaceRoots)(
                    configuredTags(snapshot).pipe(HashMap.values, Array.fromIterable),
                    doc.uri,
                    reference.name,
                    reference.interface
                  )?.definition;
                const text = doc.getText();
                const offset = doc.offsetAt(params.position);
                const binding = [...text.matchAll(/\{[!#]\s*([vc])\.([\w$]+)[^}]*\}/g)].find(
                  match => offset >= match.index && offset <= match.index + match[0].length
                );
                if (isUndefined(binding)) return undefined;
                if (binding[1] === 'v') {
                  const tree = html.parseHTMLDocument(doc);
                  const attribute = markupNodes(tree.roots).find(
                    node =>
                      node.tag === 'aura:attribute' &&
                      node.parent === tree.roots[0] &&
                      unquote(node.attributes?.name) === binding[2]
                  );
                  if (!isUndefined(attribute)) return auraAttributeNameLocation(html)(doc)(attribute);
                }
                const uri = Utils.joinPath(
                  Utils.dirname(URI.parse(doc.uri)),
                  `${Utils.basename(URI.parse(doc.uri)).replace(/\.[^.]+$/, '')}Controller.js`
                ).toString();
                const exists = yield* stat(uri).pipe(Effect.option);
                return Option.isSome(exists) && exists.value?.exists === true && exists.value.type === 'file'
                  ? { uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }
                  : undefined;
              })
            ),
            run(token)
          )
        );
        const withDocument = <A>(
          uri: string,
          use: (doc: TextDocument, snapshot: Effect.Effect.Success<typeof readIndex>) => A
        ) =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot => {
              const doc = getOpenOrWorkspaceDocument(snapshot.workspaceDocumentsByUri)(uri);
              return isNotUndefined(doc) && markupFile(uri) ? use(doc, snapshot) : undefined;
            })
          );
        const formatDocument = (
          params: DocumentFormattingParams & Partial<Pick<DocumentRangeFormattingParams, 'range'>>
        ) =>
          documentSettings(params.textDocument.uri).pipe(
            Effect.flatMap(settings =>
              withDocument(params.textDocument.uri, doc =>
                settings.formatEnabled ? html.format(doc, params.range, { ...settings.format, ...params.options }) : []
              )
            )
          );
        connection.onDocumentFormatting((params, token) => formatDocument(params).pipe(run(token)));
        connection.onDocumentRangeFormatting((params, token) => formatDocument(params).pipe(run(token)));
        connection.onDocumentSymbol((params, token) =>
          withDocument(params.textDocument.uri, doc => html.findDocumentSymbols(doc, html.parseHTMLDocument(doc))).pipe(
            run(token)
          )
        );
        connection.onFoldingRanges((params, token) =>
          withDocument(params.textDocument.uri, doc => html.getFoldingRanges(doc)).pipe(run(token))
        );
        connection.onDocumentHighlight((params, token) =>
          withDocument(params.textDocument.uri, doc =>
            html.findDocumentHighlights(doc, params.position, html.parseHTMLDocument(doc))
          ).pipe(run(token))
        );
        connection.onSelectionRanges((params, token) =>
          withDocument(params.textDocument.uri, doc => html.getSelectionRanges(doc, params.positions)).pipe(run(token))
        );
        connection.onDocumentLinks((params, token) =>
          withDocument(params.textDocument.uri, doc =>
            html.findDocumentLinks(doc, {
              resolveReference: (reference, base) => resolveMarkupLink(base)(reference)
            })
          ).pipe(run(token))
        );
        connection.onRequest(HTML_AUTO_INSERT_REQUEST, (params: HtmlAutoInsertParams, token) =>
          withDocument(params.textDocument.uri, (doc, snapshot) => {
            setDocumentData(snapshot)(doc);
            const tree = html.parseHTMLDocument(doc);
            return params.kind === 'autoClose'
              ? html.doTagComplete(doc, params.position, tree)
              : html.doQuoteComplete(doc, params.position, tree);
          }).pipe(run(token))
        );
        yield* Effect.acquireRelease(
          Effect.sync(() => documents.listen(connection)),
          subscription => Effect.sync(() => subscription.dispose())
        );
        return {};
      })
  }
) {}

/** Register markup-only handlers; the transport owner calls connection.listen afterwards. */
export const registerAuraMarkupServer = (connection: Connection): void => {
  const runtime = ManagedRuntime.make(AuraMarkupServer.Default(connection));
  runtime.runSync(AuraMarkupServer);
  connection.onShutdown(() => runtime.dispose());
  connection.onExit(() => Effect.runFork(runtime.disposeEffect));
};
