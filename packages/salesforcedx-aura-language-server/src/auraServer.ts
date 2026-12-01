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
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Option from 'effect/Option';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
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
  DidChangeWorkspaceFoldersNotification,
  type Connection,
  type Location,
  type CancellationToken
} from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI, Utils } from 'vscode-uri';
import { decodeAttributeInfo, decodeTagInfo, tagDocumentation, type TagInfo } from './attributeInfo';
import standard from './resources/aura-standard.json';
import system from './resources/transformed-aura-system.json';
import { componentFromFile } from './util/componentUtil';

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
const SfdxProjectConfigSchema = Schema.Struct({
  packageDirectories: Schema.Array(Schema.Struct({ path: Schema.String }))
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
const nodes = (roots: Node[]): Node[] => roots.flatMap(node => [node, ...nodes(node.children)]);
const staticTags = { ...standard, ...system };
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
          documentation: attribute.description
        })
      )
    })
  ])
);
type CustomTag = TagInfo & { file: string };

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
        const markupIndex = yield* Ref.make({
          customTagsByUri: HashMap.empty<string, CustomTag>(),
          workspaceDocumentsByUri: HashMap.empty<string, TextDocument>(),
          generations: HashMap.empty<string, number>(),
          workspaceFolderUris: Array.empty<string>(),
          sfdxPackageDirectoryUris: HashSet.empty<string>(),
          revision: 0
        });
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
        const getOpenOrWorkspaceDocument =
          (workspaceDocumentsByUri: HashMap.HashMap<string, TextDocument>) =>
          (uri: string): TextDocument | undefined =>
            documents.get(uri) ?? HashMap.get(workspaceDocumentsByUri, uri).pipe(Option.getOrUndefined);
        const auraTagNameForUri =
          (workspace: { workspaceFolderUris: readonly string[]; sfdxPackageDirectoryUris: HashSet.HashSet<string> }) =>
          (uri: string): string | undefined => {
            const target = URI.parse(uri);
            if (
              !workspace.workspaceFolderUris.some(root => {
                const folder = URI.parse(root);
                return (
                  folder.scheme === target.scheme &&
                  folder.authority === target.authority &&
                  (target.path === folder.path || target.path.startsWith(`${folder.path.replace(/\/$/, '')}/`))
                );
              })
            )
              return;
            const segments = target.path.split('/');
            const sfdx = [...workspace.sfdxPackageDirectoryUris].some(root => uri.startsWith(`${root}/`));
            const aura = Math.max(segments.lastIndexOf('aura'), segments.lastIndexOf('components'));
            if (aura < 0) return;
            return componentFromFile(uri, sfdx || aura === segments.length - 3) ?? undefined;
          };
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
          const all = nodes(html.parseHTMLDocument(doc).roots);
          const root = all[0];
          const tag: CustomTag = {
            name,
            namespace: name.split(':')[0],
            file: uri,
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
                  documentation: unquote(node.attributes?.description),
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
          const generation = HashMap.get((yield* Ref.get(markupIndex)).generations, uri).pipe(
            Option.getOrElse(() => 0)
          );
          const content = yield* read(uri).pipe(Effect.tapError(report), Effect.option);
          const loaded = yield* Ref.modify(markupIndex, value => {
            if (generation !== HashMap.get(value.generations, uri).pipe(Option.getOrElse(() => 0)))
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
          const { revision, workspaceFolderUris } = yield* Ref.get(markupIndex);
          const discovered = yield* Effect.forEach(
            workspaceFolderUris,
            Effect.fn('Aura.indexRoot')(function* (root) {
              const config = yield* read(Utils.joinPath(URI.parse(root), 'sfdx-project.json').toString()).pipe(
                Effect.flatMap(Schema.decodeUnknown(Schema.parseJson(SfdxProjectConfigSchema))),
                Effect.option
              );
              const bases = Option.isSome(config)
                ? config.value.packageDirectories.map(directory =>
                    Utils.joinPath(URI.parse(root), directory.path).toString()
                  )
                : [root];
              const files = yield* Effect.forEach(
                bases,
                Effect.fn('Aura.indexPackage')(function* (base) {
                  return (yield* find(base, '**/*.{cmp,app,evt,intf}')).filter(uri =>
                    /\/(aura|components)\//.test(URI.parse(uri).path)
                  );
                })
              );
              return { sfdxPackageDirectoryUris: Option.isSome(config) ? bases : [], files: files.flat() };
            })
          );
          const found = HashSet.fromIterable(discovered.flatMap(root => root.files));
          yield* Ref.update(markupIndex, value => ({
            ...value,
            sfdxPackageDirectoryUris: HashSet.fromIterable(discovered.flatMap(root => root.sfdxPackageDirectoryUris))
          }));
          yield* Effect.forEach(
            Array.fromIterable(HashMap.keys((yield* Ref.get(markupIndex)).workspaceDocumentsByUri)).filter(
              uri => !HashSet.has(found, uri)
            ),
            Effect.fn('Aura.removeFile')(function* (uri) {
              yield* Ref.update(markupIndex, value => ({
                ...value,
                workspaceDocumentsByUri: HashMap.remove(value.workspaceDocumentsByUri, uri)
              }));
              yield* updateCustomTagFromDocument(uri);
            })
          );
          yield* Effect.forEach(found, load, { concurrency: 8, discard: true });
          const snapshot = yield* Ref.get(markupIndex);
          yield* Effect.forEach(
            Array.fromIterable(HashMap.keys(snapshot.customTagsByUri)).filter(uri =>
              isUndefined(auraTagNameForUri(snapshot)(uri))
            ),
            removeCustomTag,
            { discard: true }
          );
          yield* Effect.forEach(
            documents.all().filter(document => componentMarkupFile(document.uri) && !HashSet.has(found, document.uri)),
            document => updateCustomTagFromDocument(document.uri),
            { discard: true }
          );
          return (yield* Ref.get(markupIndex)).revision === revision;
        });
        const refresh = index().pipe(Effect.repeat({ until: settled => settled }), Effect.asVoid);
        const provider: IHTMLDataProvider = {
          getId: () => 'aura',
          isApplicable: () => true,
          provideTags: () =>
            // The HTML SDK's provider is synchronous; read the same Effect-owned index at this boundary.
            [...allTags(runSync(Ref.get(markupIndex)).customTagsByUri)].map(([name, tag]) => ({
              name,
              description: tagDocumentation(tag),
              attributes: tag.attributes.map(attribute => ({
                name: attribute.name,
                description: isUndefined(attribute.type)
                  ? attribute.documentation
                  : [`*${attribute.type}*`, attribute.documentation].filter(isNotUndefined).join(' ')
              }))
            })),
          provideAttributes: tag => provider.provideTags().find(item => item.name === tag)?.attributes ?? [],
          provideValues: () => []
        };
        // Aura attributes (e.g. title) must win over HTML global attributes with the same name.
        html.setDataProviders(false, [provider, getDefaultHTMLDataProvider()]);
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
        const enqueue = (effect: Effect.Effect<void, WorkspaceReadError>): void => {
          effect.pipe(
            serial.withPermits(1),
            Effect.catchTag('WorkspaceReadError', report),
            Effect.forkIn(scope),
            runSync
          );
        };
        connection.onInitialize(params => {
          runSync(
            Ref.update(markupIndex, value => ({
              ...value,
              workspaceFolderUris:
                params.workspaceFolders?.map(folder => folder.uri) ??
                (typeof params.rootUri === 'string' ? [params.rootUri] : [])
            }))
          );
          return {
            capabilities: {
              textDocumentSync: TextDocumentSyncKind.Full,
              completionProvider: { triggerCharacters: ['.', ':', '<', '"', '=', '/', '>'] },
              hoverProvider: true,
              definitionProvider: true,
              workspace: { workspaceFolders: { supported: true, changeNotifications: true } }
            }
          };
        });
        connection.onInitialized(() =>
          enqueue(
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
              Effect.tap(() => Effect.promise(() => connection.sendNotification('custom/auraServerReady')))
            )
          )
        );
        const filesChanged = (uris: readonly string[]) =>
          Ref.update(markupIndex, value => ({
            ...value,
            revision: value.revision + 1,
            generations: uris.reduce(
              (generations, uri) =>
                HashMap.set(generations, uri, HashMap.get(generations, uri).pipe(Option.getOrElse(() => 0)) + 1),
              value.generations
            )
          }));
        connection.onDidChangeWatchedFiles(params => {
          runSync(filesChanged(params.changes.map(change => change.uri)));
          enqueue(refresh);
        });
        connection.onNotification(DidChangeWorkspaceFoldersNotification.type, params => {
          runSync(
            Ref.update(markupIndex, value => ({
              ...value,
              workspaceFolderUris: [
                ...value.workspaceFolderUris.filter(root => !params.event.removed.some(folder => folder.uri === root)),
                ...params.event.added.map(folder => folder.uri)
              ],
              revision: value.revision + 1
            }))
          );
          enqueue(refresh);
        });
        documents.onDidChangeContent(({ document }) => {
          runSync(filesChanged([document.uri]));
          if (componentMarkupFile(document.uri)) enqueue(updateCustomTagFromDocument(document.uri));
        });
        documents.onDidClose(({ document }) => {
          runSync(filesChanged([document.uri]));
          if (componentMarkupFile(document.uri)) enqueue(reloadClosedMarkupDocument(document.uri));
        });
        connection.onRequest('salesforce/listComponents', () =>
          Deferred.await(ready).pipe(
            Effect.zipRight(Ref.get(markupIndex)),
            Effect.map(snapshot => JSON.stringify([...allTags(snapshot.customTagsByUri)])),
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
                    ...Array.fromIterable(HashMap.values(snapshot.customTagsByUri)).map(tag => tag.name)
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
              return !isUndefined(doc) && markupFile(doc.uri)
                ? html.doComplete(doc, params.position, html.parseHTMLDocument(doc))
                : { items: [], isIncomplete: false };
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
                Option.map(doc => html.doHover(doc, params.position, html.parseHTMLDocument(doc))),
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
                const doc = getOpenOrWorkspaceDocument((yield* Ref.get(markupIndex)).workspaceDocumentsByUri)(
                  params.textDocument.uri
                );
                if (isUndefined(doc) || !markupFile(doc.uri)) return undefined;
                const text = doc.getText();
                const offset = doc.offsetAt(params.position);
                const binding = [...text.matchAll(/\{[!#]\s*([vc])\.([\w$]+)[^}]*\}/g)].find(
                  match => offset >= match.index && offset <= match.index + match[0].length
                );
                if (isUndefined(binding)) return undefined;
                if (binding[1] === 'v') {
                  const tree = html.parseHTMLDocument(doc);
                  const attribute = nodes(tree.roots).find(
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
