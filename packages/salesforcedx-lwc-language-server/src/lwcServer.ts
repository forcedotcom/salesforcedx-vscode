/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  Logger,
  getBasename,
  LspFileSystemAccessor,
  type NormalizedPath,
  type WorkspaceType,
  LWC_SERVER_READY_NOTIFICATION
} from '@salesforce/salesforcedx-lightning-lsp-common';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import * as Cause from 'effect/Cause';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { identity, pipe } from 'effect/Function';
import * as Iterable from 'effect/Iterable';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isError } from 'effect/Predicate';
import * as Result from 'effect/Result';
import { basename, dirname, parse } from 'node:path';
import {
  getLanguageService,
  type LanguageService,
  type HTMLDocument,
  type CompletionList,
  TokenType,
  type Hover,
  type CompletionItem,
  CompletionItemKind
} from 'vscode-html-languageservice';
import {
  type Connection,
  TextDocuments,
  type TextDocumentChangeEvent,
  Location,
  type WorkspaceFolder,
  type InitializeResult,
  type InitializeParams,
  type TextDocumentPositionParams,
  type CompletionParams,
  type DidChangeWatchedFilesParams,
  ShowMessageNotification,
  MessageType,
  FileChangeType,
  type Position,
  type Range,
  TextDocumentSyncKind
} from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI, Utils } from 'vscode-uri';
import { AuraDataProvider } from './auraDataProvider';
import ComponentIndexer from './componentIndexer';
import { TYPESCRIPT_SUPPORT_SETTING } from './constants';
import { LWCWorkspaceContext } from './context/lwcContext';
import { compileDocument as javascriptCompileDocument, toVSCodeRange } from './javascript/compiler';
import { LWCDataProvider } from './lwcDataProvider';
import { nls } from './messages';

import {
  type Tag,
  getTagName,
  getLwcTypingsName,
  getClassMembers,
  getAttribute,
  getAllLocations,
  updateTagMetadata,
  getClassMemberLocation
} from './tag';
import templateLinter from './template/linter';
import {
  type TypingIndexerData,
  createNewMetaTypings,
  deleteStaleMetaTypings,
  saveCustomLabelTypings,
  initializeTypings
} from './typingIndexer';

const propertyRegex = new RegExp(/\{(?<property>\w+)\.*.*\}/);
const iteratorRegex = new RegExp(/iterator:(?<name>\w+)/);

type Token = 'tag' | 'attributeKey' | 'attributeValue' | 'dynamicAttributeValue' | 'content' | 'dynamicContent';

type CursorInfo = {
  name: string;
  type: Token;
  tag?: string;
  range?: Range;
};

export const findDynamicContent = (text: string, offset: number): string | null =>
  pipe(
    text.matchAll(/\{(?<property>\w+)(?:[.:]\w+)?\}/g),
    Iterable.takeWhile(entry => entry.index < offset),
    Iterable.findFirst(entry => entry.index + entry[0].length > offset),
    Option.getOrUndefined,
    match => match?.groups?.property ?? null
  );

const isLWCWatchedDirectory = (context: LWCWorkspaceContext, filePath: NormalizedPath) =>
  Effect.tryPromise(() => context.isFileInsideModulesRoots(filePath));

const containsDeletedLwcWatchedDirectory = (context: LWCWorkspaceContext, deletedPaths: readonly NormalizedPath[]) =>
  Effect.findFirst(deletedPaths, filePath =>
    isLWCWatchedDirectory(context, filePath).pipe(
      Effect.map(insideLwcWatchedDirectory => {
        if (!insideLwcWatchedDirectory) return false;
        const { dir, name, ext } = parse(filePath);
        const folder = basename(dir);
        const parentFolder = basename(dirname(dir));
        // LWC component OR folder deletion, subdirectory of lwc or lwc directory itself
        return (
          ((ext.endsWith('.ts') || ext.endsWith('.js')) && folder === name && parentFolder === 'lwc') ||
          (!ext && (folder === 'lwc' || name === 'lwc'))
        );
      })
    )
  ).pipe(Effect.map(Option.isSome));

const shouldCompleteJavascript = (params: CompletionParams): boolean => params.context?.triggerCharacter !== '{';

export class LwcServer {
  public readonly connection: Connection;
  public readonly documents: TextDocuments<TextDocument> = new TextDocuments(TextDocument);
  protected context!: LWCWorkspaceContext;
  public workspaceFolders!: WorkspaceFolder[];
  public workspaceRoots!: NormalizedPath[];
  /** Set to true when performDelayedInitialization completes successfully (for tests and client). */
  public isDelayedInitializationComplete = false;
  public componentIndexer!: ComponentIndexer;
  public languageService!: LanguageService;
  public auraDataProvider!: AuraDataProvider;
  public lwcDataProvider!: LWCDataProvider;
  public fileSystemAccessor: LspFileSystemAccessor;
  /** Data bag used to call typing indexer functions on file-change events. Set after delayed init. */
  private typingIndexerData: TypingIndexerData | undefined;
  protected workspaceType: WorkspaceType;

  constructor(
    connection: Connection,
    private readonly onDocumentOpened?: (
      server: LwcServer,
      document: TextDocument,
      workspaceType: WorkspaceType
    ) => void
  ) {
    this.connection = connection;
    this.fileSystemAccessor = new LspFileSystemAccessor();

    this.connection.onInitialize(params => this.onInitialize(params));
    this.connection.onCompletion(params => this.onCompletion(params));
    this.connection.onCompletionResolve(item => this.onCompletionResolve(item));
    this.connection.onHover(params => this.onHover(params));
    this.connection.onShutdown(() => this.onShutdown());
    this.connection.onDefinition(params => this.onDefinition(params));
    this.connection.onDidChangeWatchedFiles(params => {
      this.updateWatchedFiles(params).pipe(Effect.runFork);
    });
    this.workspaceType = 'UNKNOWN';
    this.documents.listen(this.connection);
  }

  public onInitialize(params: InitializeParams): InitializeResult {
    this.workspaceFolders = params.workspaceFolders ?? [];
    this.workspaceType = params.initializationOptions?.workspaceType ?? 'UNKNOWN';
    const sfdxTypingsDir: string | undefined = params.initializationOptions?.sfdxTypingsDir;

    // Set workspace folder URIs first so the provider can convert paths to the client's scheme (e.g. memfs:// in browser).
    // Without this, fileExists/getFileStat send file:// URIs and the client cannot find files in memfs.
    this.fileSystemAccessor.setWorkspaceFolderUris(this.workspaceFolders.map(f => f.uri));
    this.fileSystemAccessor.setConnection(this.connection);

    // Normalize workspaceRoots at entry point to ensure all paths are consistent
    // Use uriToNormalizedPath to handle both file:// and memfs:// schemes correctly
    // This ensures all downstream code receives normalized paths
    this.workspaceRoots = this.workspaceFolders.map(folder => this.fileSystemAccessor.uriToNormalizedPath(folder.uri));

    // Set up document event handlers
    this.documents.onDidOpen(changeEvent => this.onDidOpen(changeEvent));
    this.documents.onDidChangeContent(changeEvent => this.onDidChangeContent(changeEvent));
    this.documents.onDidSave(changeEvent => this.onDidSave(changeEvent));

    // Create context but don't initialize yet - wait for files to be loaded via onDidOpen
    this.context = new LWCWorkspaceContext(this.workspaceRoots, this.fileSystemAccessor, this.connection, {
      sfdxTypingsDir
    });

    // Return capabilities immediately so the client sends the Initialize response and attaches
    // workspace/readFile and workspace/stat handlers. Defer performDelayedInitialization to the next tick
    // so the client has time to attach handlers before we send any workspace/readFile or workspace/stat.
    Effect.suspend(() => this.performDelayedInitialization()).pipe(Effect.delay(Duration.zero), Effect.runFork);

    return this.capabilities;
  }

  // eslint-disable-next-line class-methods-use-this -- Keep the instance getter used by initialization and server callers.
  public get capabilities(): InitializeResult {
    return {
      capabilities: {
        textDocumentSync: {
          openClose: true,
          change: TextDocumentSyncKind.Full
        },
        completionProvider: {
          resolveProvider: true,
          triggerCharacters: ['.', '-', '_', '<', '"', '=', '/', '>', '{']
        },
        hoverProvider: true,
        definitionProvider: true,
        workspace: {
          workspaceFolders: {
            supported: true
          }
        }
      }
    };
  }

  public async isTsSupportEnabled(): Promise<boolean> {
    return Boolean(await this.connection.workspace.getConfiguration(TYPESCRIPT_SUPPORT_SETTING));
  }

  public async onCompletion(params: CompletionParams): Promise<CompletionList | undefined> {
    const {
      position,
      textDocument: { uri }
    } = params;

    const doc = this.documents.get(uri);
    if (!doc) {
      return;
    }

    if (!this.languageService) {
      Logger.error('[LWC Server] onCompletion: languageService is not initialized');
      return;
    }

    const htmlDoc: HTMLDocument = this.languageService.parseHTMLDocument(doc);

    if (await this.context.isLWCTemplate(doc)) {
      this.auraDataProvider.activated = false; // provide completions for lwc components in an Aura template
      this.lwcDataProvider.activated = true; // provide completions for lwc components in an LWC template
      const shouldProvideBindings = this.shouldProvideBindingsInHTML(params);
      if (shouldProvideBindings) {
        const docBasename = getBasename(doc);
        const customTags: CompletionItem[] = this.findBindItems(docBasename);
        return {
          isIncomplete: false,
          items: customTags
        };
      }
    } else if (await this.context.isLWCJavascript(doc)) {
      const shouldComplete = shouldCompleteJavascript(params);
      if (shouldComplete && this.componentIndexer) {
        const customData = this.componentIndexer.getCustomData();
        const customTags = customData.map(tag => ({
          label: getLwcTypingsName(tag),
          kind: CompletionItemKind.Folder
        }));
        return {
          isIncomplete: false,
          items: customTags
        };
      } else {
        return;
      }
    } else if (await this.context.isAuraMarkup(doc)) {
      this.auraDataProvider.activated = true;
      this.lwcDataProvider.activated = false;
    } else {
      return;
    }

    const languageServiceResult = this.languageService.doComplete(doc, position, htmlDoc);
    return languageServiceResult;
  }

  public shouldProvideBindingsInHTML(params: CompletionParams): boolean {
    return params.context?.triggerCharacter === '{' || this.isWithinCurlyBraces(params);
  }

  public isWithinCurlyBraces(params: CompletionParams): boolean {
    const position = params.position;
    const doc = this.documents.get(params.textDocument.uri);
    if (!doc) {
      return false;
    }
    const offset = doc.offsetAt(position);
    const text = doc.getText();
    const openingBrace = text.lastIndexOf('{', offset - 1);
    return openingBrace >= 0 && openingBrace < offset && /^[\w$]*$/.test(text.slice(openingBrace + 1, offset));
  }

  public findBindItems(docBasename: string): CompletionItem[] {
    const customTags: CompletionItem[] = [];
    if (!this.componentIndexer) {
      return customTags;
    }
    const allTags = this.componentIndexer.getCustomData();
    allTags.forEach(tag => {
      const tagName = getTagName(tag);
      if (tagName === docBasename) {
        const classMembers = getClassMembers(tag);
        classMembers.forEach(cm => {
          const bindName = `${getTagName(tag)}.${cm.name}`;
          const kind = cm.type === 'method' ? CompletionItemKind.Function : CompletionItemKind.Property;
          const detail = cm.decorator ? `@${cm.decorator}` : '';
          customTags.push({ label: cm.name, kind, documentation: bindName, detail, sortText: bindName });
        });
      }
    });
    return customTags;
  }

  // eslint-disable-next-line class-methods-use-this -- Preserve the instance hook registered with the LSP connection.
  public onCompletionResolve(item: CompletionItem): CompletionItem {
    return item;
  }

  public async onHover(params: TextDocumentPositionParams): Promise<Hover | null> {
    if (!params?.textDocument || !params.position) {
      Logger.warn('[onHover] Missing params or position');
      return null;
    }

    const {
      position,
      textDocument: { uri }
    } = params;

    const doc = this.documents.get(uri);
    if (!doc) {
      Logger.warn(`[onHover] Document not found for URI: ${uri}`);
      return null;
    }

    if (!this.languageService) {
      return { contents: nls.localize('server_initializing_message') };
    }

    return Effect.gen({ self: this }, function* () {
      const htmlDoc = yield* Effect.try(() => this.languageService.parseHTMLDocument(doc));
      const lwcHover = yield* Effect.tryPromise(async () => {
        if (await this.context.isLWCTemplate(doc)) {
          this.auraDataProvider.activated = false;
          this.lwcDataProvider.activated = true;
          return this.languageService.doHover(doc, position, htmlDoc);
        }
      }).pipe(
        Effect.orElseSucceed(({ cause: error }) => {
          Logger.error(`[onHover] Error checking isLWCTemplate: ${getErrorMessage(error)}`, error);
          return undefined;
        })
      );
      // A null hover still means the LWC provider handled this document.
      if (lwcHover !== undefined) return lwcHover;

      return yield* Effect.tryPromise(async () => {
        if (await this.context.isAuraMarkup(doc)) {
          this.auraDataProvider.activated = true;
          this.lwcDataProvider.activated = false;
          return this.languageService.doHover(doc, position, htmlDoc);
        }
        return null;
      }).pipe(
        Effect.orElseSucceed(({ cause: error }) => {
          Logger.error(`[onHover] Error checking isAuraMarkup: ${getErrorMessage(error)}`, error);
          return null;
        })
      );
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const failure = Cause.squash(cause);
          const error = Cause.isUnknownError(failure) ? failure.cause : failure;
          Logger.error(`[onHover] Unexpected error: ${getErrorMessage(error)}`, error);
          return null;
        })
      ),
      Effect.runPromise
    );
  }

  /**
   * Syncs LspFileSystemAccessor from TextDocuments when a document is opened.
   * This avoids duplicate reads - TextDocuments is the source of truth for open files.
   */
  protected onDidOpen(changeEvent: { document: TextDocument }): void {
    const { document } = changeEvent;
    const uri = document.uri;

    // Normalize URI to fsPath before syncing (entry point for path normalization)
    const normalizedPath = this.fileSystemAccessor.uriToNormalizedPath(uri);

    if (
      normalizedPath.includes('/lwc/') &&
      ['.html', '.js', '.ts'].some(extension => normalizedPath.endsWith(extension))
    ) {
      this.context.clearNamespaceCache();
    }
    this.onDocumentOpened?.(this, document, this.workspaceType);
  }

  public async onDidChangeContent(changeEvent: TextDocumentChangeEvent<TextDocument>): Promise<void> {
    const { document } = changeEvent;
    const { uri } = document;
    if (await this.context.isLWCTemplate(document)) {
      const diagnostics = templateLinter(document);
      await this.connection.sendDiagnostics({ uri, diagnostics });
    }
    if (await this.context.isLWCJavascript(document)) {
      const { metadata, diagnostics } = javascriptCompileDocument(document);
      diagnostics && (await this.connection.sendDiagnostics({ uri, diagnostics }));
      if (metadata && this.componentIndexer) {
        const tag: Tag | null = this.componentIndexer.findTagByURI(uri);
        if (tag) {
          await updateTagMetadata(tag, metadata);
        }
      }
    }
  }

  // TODO: Once the LWC custom module resolution plugin has been developed in the language server
  // this can be removed.
  public onDidChangeWatchedFiles(changeEvent: DidChangeWatchedFilesParams): Promise<void> {
    return this.updateWatchedFiles(changeEvent).pipe(Effect.runPromise);
  }

  private updateWatchedFiles(changeEvent: DidChangeWatchedFilesParams) {
    return Effect.gen({ self: this }, function* () {
      if (this.context.type !== 'SFDX') return;
      const { changes } = changeEvent;

      // The first bundle can create an LWC root after initial discovery cached no roots.
      // Directory-create events are not watched, so refresh before classifying file creates.
      if (changes.some(event => event.type === FileChangeType.Created && event.uri.includes('/lwc/'))) {
        this.context.updateNamespaceRootTypeCache();
      }

      // Match the path format used by namespace discovery, including relative paths in web workspaces.
      const createdPaths = changes
        .filter(event => event.type === FileChangeType.Created)
        .map(event => this.fileSystemAccessor.uriToNormalizedPath(event.uri));
      const deletedPaths = changes
        .filter(event => event.type === FileChangeType.Deleted)
        .map(event => this.fileSystemAccessor.uriToNormalizedPath(event.uri));
      const lwcRootCreated = createdPaths.some(path => basename(path) === 'lwc');
      const lwcDeleted = yield* containsDeletedLwcWatchedDirectory(this.context, deletedPaths);

      const newBundleJsPaths =
        lwcRootCreated || lwcDeleted
          ? []
          : yield* Effect.filter(createdPaths, filePath =>
              isLWCWatchedDirectory(this.context, filePath).pipe(
                Effect.map(insideLwcWatchedDirectory => {
                  if (!insideLwcWatchedDirectory) return false;
                  const { dir, name: fileName, ext } = parse(filePath);
                  const folderName = basename(dir);
                  const parentFolder = basename(dirname(dir));
                  return /.*(.ts|.js)$/.test(ext) && folderName === fileName && parentFolder === 'lwc';
                })
              )
            );

      const shouldRefreshComponentIndex = lwcRootCreated || lwcDeleted || newBundleJsPaths.length > 0;

      yield* Effect.tryPromise(() => this.isTsSupportEnabled()).pipe(
        Effect.flatMap(hasTsEnabled => {
          if (!hasTsEnabled) return Effect.void;
          if (lwcRootCreated) this.context.updateNamespaceRootTypeCache();
          if (!this.componentIndexer) return Effect.void;
          if (lwcRootCreated || lwcDeleted) return this.componentIndexer.refreshSfdxTsConfigPath();
          return newBundleJsPaths.length > 0
            ? this.componentIndexer.insertSfdxTsConfigPath(newBundleJsPaths)
            : Effect.void;
        }),
        Effect.catchCause(cause => this.notifyWatchedFileError('updating tsconfig.sfdx.json path mapping', cause))
      );

      if (shouldRefreshComponentIndex && this.componentIndexer) {
        const componentIndexer = this.componentIndexer;
        yield* Effect.tryPromise(() => componentIndexer.init());
      }

      if (this.typingIndexerData) {
        const hasMetaChange = changes.some(
          e =>
            e.uri.endsWith('.resource-meta.xml') ||
            e.uri.endsWith('.asset-meta.xml') ||
            e.uri.endsWith('.messageChannel-meta.xml')
        );
        const hasLabelChange = changes.some(e => e.uri.toLowerCase().endsWith('customlabels.labels-meta.xml'));
        // Internal / tooling flows may update CustomLabels in the same batch as a new bundle without a separate
        // watched-file event ordering guarantee; refreshing typings when a new LWC bundle meta is created keeps
        // `.sfdx/typings/lwc/customlabels.d.ts` aligned without requiring a VS Code reload.
        const hasNewLwcBundleMetaCreated = changes.some(
          e => e.type === FileChangeType.Created && e.uri.includes('/lwc/') && e.uri.endsWith('.js-meta.xml')
        );
        const typingIndexerData = this.typingIndexerData;
        yield* Effect.tryPromise(async () => {
          if (hasMetaChange) {
            await createNewMetaTypings(typingIndexerData);
            await deleteStaleMetaTypings(typingIndexerData);
          }
          if (hasLabelChange || hasNewLwcBundleMetaCreated) {
            await saveCustomLabelTypings(typingIndexerData);
          }
        }).pipe(Effect.catchCause(cause => this.notifyWatchedFileError('updating typings', cause)));
      }
    });
  }

  private notifyWatchedFileError(operation: string, cause: Cause.Cause<unknown>) {
    const error = Cause.squash(cause);
    return Effect.tryPromise(() =>
      this.connection.sendNotification(ShowMessageNotification.type, {
        type: MessageType.Error,
        message: `Error ${operation}: ${getErrorMessage(Cause.isUnknownError(error) ? error.cause : error)}`
      })
    );
  }

  public async onDidSave(change: TextDocumentChangeEvent<TextDocument>): Promise<void> {
    const { document } = change;

    if (await this.context.isLWCJavascript(document)) {
      const { metadata } = javascriptCompileDocument(document);
      if (metadata && this.componentIndexer) {
        const tag: Tag | null = this.componentIndexer.findTagByURI(document.uri);
        if (tag) {
          await updateTagMetadata(tag, metadata);
        }
      }
    }
  }

  public async onShutdown(): Promise<void> {
    // Persist custom components for faster startup on next session
    if (this.componentIndexer) {
      await this.componentIndexer.persistCustomComponents();
    }
  }

  public async onExit(): Promise<void> {
    // Persist custom components for faster startup on next session
    if (this.componentIndexer) {
      await this.componentIndexer.persistCustomComponents();
    }
  }

  public async onDefinition(params: TextDocumentPositionParams): Promise<Location[]> {
    return Effect.gen({ self: this }, function* () {
      const cursorInfo = this.cursorInfo(params);
      if (!cursorInfo) return [];

      const tag = cursorInfo.tag && this.componentIndexer ? this.componentIndexer.findTagByName(cursorInfo.tag) : null;
      return yield* Match.value(cursorInfo.type).pipe(
        Match.withReturnType<Effect.Effect<Location[]>>(),
        Match.when('tag', () => {
          if (!tag) {
            Logger.warn(`[onDefinition] Tag not found for name: ${cursorInfo.tag}`);
            return Effect.succeed([]);
          }
          return getAllLocations(tag, this.fileSystemAccessor).pipe(
            Effect.catchCause(cause =>
              Effect.sync(() => {
                const failure = Cause.squash(cause);
                const error = Cause.isUnknownError(failure) ? failure.cause : failure;
                Logger.error(
                  `[onDefinition] Error getting all locations for tag ${cursorInfo.tag}: ${getErrorMessage(error)}`,
                  error
                );
                return [];
              })
            )
          );
        }),
        Match.when('attributeKey', () =>
          Effect.sync(() => {
            const attr = tag ? getAttribute(tag, cursorInfo.name) : null;
            if (attr?.location) return [attr.location];
            Logger.warn(`[onDefinition] No location found for attribute: ${cursorInfo.name}`);
            return [];
          })
        ),
        Match.whenOr('dynamicContent', 'dynamicAttributeValue', () =>
          Effect.sync(() => {
            const { uri } = params.textDocument;
            if (cursorInfo.range) return [Location.create(uri, cursorInfo.range)];
            return Result.try({
              try: () => {
                // Open documents can be newer than the component index, especially just after bundle creation.
                const script =
                  this.documents.get(uri.replace(/\.html$/, '.js')) ??
                  this.documents.get(uri.replace(/\.html$/, '.ts'));
                if (script) {
                  const metadata = Result.try(() => javascriptCompileDocument(script)).pipe(
                    Result.getOrUndefined
                  )?.metadata;
                  if (metadata) {
                    const memberLocation = metadata.classMembers?.find(member => member.name === cursorInfo.name)?.loc;
                    return memberLocation ? [Location.create(script.uri, toVSCodeRange(memberLocation))] : [];
                  }
                }
                if (!this.componentIndexer) {
                  Logger.warn('[onDefinition] Component indexer not available');
                  return [];
                }
                const component = this.componentIndexer.findTagByURI(uri);
                if (!component) {
                  Logger.warn(
                    `[onDefinition] Component not found for URI: ${uri}. This may indicate the component indexer hasn't finished indexing yet.`
                  );
                  return [];
                }
                const location = getClassMemberLocation(component, cursorInfo.name, this.fileSystemAccessor);
                return location ? [location] : [];
              },
              catch: identity
            }).pipe(
              Result.getOrElse(error => {
                Logger.error(`[onDefinition] Error getting class member location: ${getErrorMessage(error)}`, error);
                return [];
              })
            );
          })
        ),
        Match.whenOr('attributeValue', 'content', () => Effect.succeed([])),
        Match.exhaustive
      );
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          Logger.error(`[onDefinition] Unexpected error: ${getErrorMessage(error)}`, error);
          return [];
        })
      ),
      Effect.runPromise
    );
  }

  public cursorInfo(
    { textDocument: { uri }, position }: TextDocumentPositionParams,
    document?: TextDocument
  ): CursorInfo | undefined {
    if (!this.languageService) {
      return;
    }
    const doc = document ?? this.documents.get(uri);
    const offset = doc?.offsetAt(position);
    const scanner = doc ? this.languageService.createScanner(doc.getText()) : null;
    if (!scanner || !offset || !doc) {
      return;
    }
    /* eslint-disable functional/no-let -- The scanner tracks the current token, tag, and attribute as it advances. */
    let token: TokenType;
    let tag: string | undefined;
    let attributeName: string | undefined;
    /* eslint-enable functional/no-let */
    const iterators: { name: string; range: { start: Position; end: Position } }[] = [];

    // eslint-disable-next-line functional/no-loop-statements -- The stateful HTML scanner stops at the cursor without scanning the rest of the document.
    do {
      token = scanner.scan();
      if (token === TokenType.StartTag) {
        tag = scanner.getTokenText();
      }
      if (token === TokenType.AttributeName) {
        attributeName = scanner.getTokenText();
        const iterator = iteratorRegex.exec(attributeName);
        if (iterator) {
          iterators.unshift({
            name: iterator?.groups?.name ?? '', // this does not account for same sibling iterators
            range: {
              start: doc?.positionAt(scanner.getTokenOffset() + 9),
              end: doc?.positionAt(scanner.getTokenEnd())
            }
          });
        }
      }
      if (token === TokenType.AttributeValue && attributeName === 'for:item') {
        iterators.unshift({
          name: scanner.getTokenText().replaceAll(/"|'/g, ''),
          range: {
            start: doc?.positionAt(scanner.getTokenOffset()),
            end: doc?.positionAt(scanner.getTokenEnd())
          }
        });
      }
    } while (token !== TokenType.EOS && scanner.getTokenEnd() <= offset);

    const content = scanner.getTokenText();

    switch (token) {
      case TokenType.StartTag:
      case TokenType.EndTag: {
        return { type: 'tag', name: tag ?? '', tag };
      }
      case TokenType.AttributeName: {
        return { type: 'attributeKey', tag, name: content };
      }
      case TokenType.AttributeValue: {
        const match = propertyRegex.exec(content);
        if (match) {
          const item = iterators.find(i => i.name === match?.groups?.property) ?? null;
          return {
            type: 'dynamicAttributeValue',
            name: match?.groups?.property ?? '',
            range: item?.range,
            tag
          };
        } else {
          return { type: 'attributeValue', name: content, tag };
        }
      }
      case TokenType.Content: {
        const relativeOffset: number = offset - scanner.getTokenOffset();
        const match = findDynamicContent(content, relativeOffset);

        if (match) {
          const item = iterators.find(i => i.name === match) ?? null;

          return {
            type: 'dynamicContent',
            name: match,
            range: item?.range,
            tag
          };
        } else {
          return {
            type: 'content',
            tag,
            name: content
          };
        }
      }
    }
  }

  public listen(): void {
    Logger.initialize(this.connection);
    this.connection.listen();
  }

  /**
   * Configures TypeScript support for the project
   * Can be overridden by subclasses to add custom logging or error handling
   */
  protected async configureTypeScriptSupport(): Promise<void> {
    const hasTsEnabled = await this.isTsSupportEnabled();
    if (hasTsEnabled) {
      await this.context.configureProjectForTs();
      if (this.componentIndexer) {
        await this.componentIndexer.updateSfdxTsConfigPath(this.connection);
      }
    }
  }

  /**
   * Performs delayed initialization of context and component indexer
   * Files are loaded into fileSystemAccessor via onDidOpen events
   */
  protected performDelayedInitialization() {
    return Effect.gen({ self: this }, function* () {
      this.context.initialize(this.workspaceType);
      const basePath = this.workspaceRoots[0];
      const [html, js, ts] = yield* Effect.all(
        [
          this.fileSystemAccessor.findFilesWithGlob('**/lwc/**/*.html', basePath),
          this.fileSystemAccessor.findFilesWithGlob('**/lwc/**/*.js', basePath),
          this.fileSystemAccessor.findFilesWithGlob('**/lwc/**/*.ts', basePath)
        ],
        { concurrency: 'unbounded' }
      );
      const hasLwcFiles = html.length > 0 || js.length > 0 || ts.length > 0;
      Logger.info(
        `[LWC] performDelayedInitialization: findFiles result html=${html.length} js=${js.length} ts=${ts.length} hasLwcFiles=${hasLwcFiles}`
      );

      if (hasLwcFiles) {
        this.context.clearNamespaceCache();
      }

      // For SFDX workspaces, wait for sfdx-project.json to be loaded before initializing component indexer
      if (this.workspaceType === 'SFDX') {
        const folder0 = this.workspaceFolders[0];
        const sfdxProjectUri = folder0 ? Utils.joinPath(URI.parse(folder0.uri), 'sfdx-project.json').toString() : '';
        const sfdxExists = sfdxProjectUri
          ? yield* Effect.tryPromise(() => this.fileSystemAccessor.fileExists(sfdxProjectUri))
          : false;
        if (!sfdxExists) {
          Logger.info(
            `[LWC] performDelayedInitialization: SFDX workspace but sfdx-project.json not found at ${sfdxProjectUri}, exiting early`
          );
          return;
        }
      }

      this.componentIndexer = new ComponentIndexer({
        workspaceRoot: this.workspaceRoots[0],
        fileSystemAccessor: this.fileSystemAccessor,
        workspaceType: this.workspaceType,
        workspaceFolderUri: this.workspaceFolders[0]?.uri
      });

      yield* Effect.tryPromise(() => this.componentIndexer.init());

      // Update data providers to use the new indexer
      this.lwcDataProvider = new LWCDataProvider({ indexer: this.componentIndexer });
      this.auraDataProvider = new AuraDataProvider({ indexer: this.componentIndexer });
      this.typingIndexerData = yield* Effect.tryPromise(() =>
        initializeTypings(this.workspaceRoots[0], this.fileSystemAccessor)
      );
      this.languageService = getLanguageService({
        customDataProviders: [this.lwcDataProvider, this.auraDataProvider],
        useDefaultDataProvider: false
      });

      yield* Effect.tryPromise(() => this.context.configureProject());
      yield* Effect.tryPromise(() => this.configureTypeScriptSupport());

      // send notification that delayed initialization is complete (only if we have components)
      void this.connection.sendNotification(LWC_SERVER_READY_NOTIFICATION);
      this.isDelayedInitializationComplete = true;
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const failure = Cause.squash(cause);
          const error = Cause.isUnknownError(failure) ? failure.cause : failure;
          Logger.error(
            `Error during delayed initialization: ${getErrorMessage(error)}`,
            isError(error) ? error : undefined
          );
        })
      )
    );
  }
}
