/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import type { DocumentContext } from 'vscode-html-languageservice';
import {
  type ColorPresentationParams,
  type CompletionItem,
  type CompletionList,
  type CompletionParams,
  type Connection,
  type Disposable,
  type DocumentColorParams,
  DocumentRangeFormattingRequest,
  type DocumentSelector,
  type InitializeParams,
  type InitializeResult,
  Position,
  RequestType,
  type ServerCapabilities,
  type SignatureHelp,
  type TextDocumentPositionParams,
  TextDocuments,
  TextDocumentSyncKind
} from 'vscode-languageserver/node';
import {
  type ColorInformation,
  ColorPresentationRequest,
  type ConfigurationParams,
  ConfigurationRequest,
  DocumentColorRequest
} from 'vscode-languageserver-protocol';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { type Diagnostic } from 'vscode-languageserver-types';
import { resolveReference } from './documentLinks';
import { type DocumentSnapshot, isCurrentSnapshot, snapshotDocument } from './documentSnapshot';
import { format } from './modes/formatting';
import { getLanguageModes, type LanguageMode, type LanguageModes, type Settings } from './modes/languageModes';

import { pushAll } from './utils/arrays';

const TagCloseRequest = {
  type: new RequestType<TextDocumentPositionParams, string, any>('html/tag')
} as const;

/** Register the LSP handlers before the transport starts listening. */
export const registerVisualforceServer = (connection: Connection): void => {
  // Create a simple text document manager. The text document manager
  // supports full document sync only
  const documents: TextDocuments<TextDocument> = new TextDocuments<TextDocument>(TextDocument);
  // Make the text document manager listen on the connection
  // for open, change and close text document events
  documents.listen(connection);

  const getDocumentSnapshot = (uri: string) => {
    const document = documents.get(uri);
    return document && snapshotDocument(document);
  };

  let workspacePath: string;
  const LanguageModesService = Context.Service<LanguageModes>('visualforce/LanguageModes');
  let runtime: ManagedRuntime.ManagedRuntime<LanguageModes, never>;
  let languageModes: LanguageModes;

  let clientSnippetSupport = false;
  let clientDynamicRegisterSupport = false;
  let scopedSettingsSupport = false;

  let globalSettings: Settings = {};
  let documentSettings: { [key: string]: Thenable<Settings> } = {};
  // remove document settings on close
  documents.onDidClose(e => {
    delete documentSettings[e.document.uri];
  });

  const getDocumentSettings = (
    textDocument: TextDocument,
    needsDocumentSettings: () => boolean
  ): Thenable<Settings> => {
    if (scopedSettingsSupport && needsDocumentSettings()) {
      let promise = documentSettings[textDocument.uri];
      if (!promise) {
        const scopeUri = textDocument.uri;
        const configRequestParam: ConfigurationParams = {
          items: [
            { scopeUri, section: 'css' },
            { scopeUri, section: 'visualforce' },
            { scopeUri, section: 'javascript' }
          ]
        };
        promise = connection
          .sendRequest(ConfigurationRequest.type, configRequestParam)
          .then(s => ({ css: s[0], visualforce: s[1], javascript: s[2] }));
        documentSettings[textDocument.uri] = promise;
      }
      return promise;
    }
    return Promise.resolve(void 0);
  };

  // After the server has started the client sends an initialize request. The server receives
  // in the passed params the rootPath of the workspace plus the client capabilities
  connection.onInitialize(async (params: InitializeParams): Promise<InitializeResult> => {
    const initializationOptions = params.initializationOptions;

    workspacePath = params.rootPath;

    const supportedLanguages = initializationOptions
      ? initializationOptions.embeddedLanguages
      : { css: true, javascript: true };
    runtime = ManagedRuntime.make(Layer.effect(LanguageModesService, getLanguageModes(supportedLanguages)));
    languageModes = await runtime.runPromise(LanguageModesService);
    documents.onDidClose(e => runtime?.runPromise(languageModes.onDocumentRemoved(e.document)));
    connection.onShutdown(() => {
      const shutdown = runtime.dispose();
      runtime = undefined;
      return shutdown;
    });

    const hasClientCapability = (...keys: string[]) => {
      let c = params.capabilities;
      for (let i = 0; c && i < keys.length; i++) {
        c = c[keys[i]];
      }
      return !!c;
    };

    clientSnippetSupport = hasClientCapability('textDocument', 'completion', 'completionItem', 'snippetSupport');
    clientDynamicRegisterSupport = hasClientCapability('workspace', 'symbol', 'dynamicRegistration');
    scopedSettingsSupport = hasClientCapability('workspace', 'configuration');
    const capabilities: ServerCapabilities = {
      // Tell the client that the server works in FULL text document sync mode
      textDocumentSync: TextDocumentSyncKind.Full,
      completionProvider: clientSnippetSupport
        ? {
            resolveProvider: true,
            triggerCharacters: ['.', ':', '<', '"', '=', '/', '>']
          }
        : null,
      hoverProvider: true,
      documentHighlightProvider: true,
      documentRangeFormattingProvider: false,
      documentLinkProvider: { resolveProvider: false },
      documentSymbolProvider: true,
      definitionProvider: true,
      signatureHelpProvider: { triggerCharacters: ['('] },
      referencesProvider: true,
      colorProvider: true
    };

    return { capabilities };
  });

  let formatterRegistration: Thenable<Disposable> = null;

  // The settings have changed. Is send on server activation as well.
  connection.onDidChangeConfiguration(change => {
    globalSettings = change.settings;

    documentSettings = {}; // reset all document settings
    languageModes.getAllModes().forEach(m => {
      if (m.configure) {
        m.configure(change.settings);
      }
    });
    documents.all().forEach(triggerValidation);

    // dynamically enable & disable the formatter
    if (clientDynamicRegisterSupport) {
      const enableFormatter = globalSettings?.visualforce?.format?.enable;
      if (enableFormatter) {
        if (!formatterRegistration) {
          const documentSelector: DocumentSelector = [{ language: 'visualforce', scheme: 'file' }];
          formatterRegistration = connection.client.register(DocumentRangeFormattingRequest.type, { documentSelector });
        }
      } else if (formatterRegistration) {
        formatterRegistration.then(r => r.dispose());
        formatterRegistration = null;
      }
    }
  });

  const pendingValidationRequests: {
    [uri: string]: ReturnType<typeof setTimeout>;
  } = {};
  const validationDelayMs = 200;

  // The content of a text document has changed. This event is emitted
  // when the text document first opened or when its content has changed.
  documents.onDidChangeContent(change => {
    triggerValidation(change.document);
  });

  // a document has closed: clear all diagnostics
  documents.onDidClose(event => {
    cleanPendingValidation(event.document);
    void connection.sendDiagnostics({ uri: event.document.uri, diagnostics: [] });
  });

  const cleanPendingValidation = (textDocument: TextDocument): void => {
    const request = pendingValidationRequests[textDocument.uri];
    if (request) {
      clearTimeout(request);
      delete pendingValidationRequests[textDocument.uri];
    }
  };

  const triggerValidation = (textDocument: TextDocument): void => {
    cleanPendingValidation(textDocument);
    // The LSP validation debounce is independent of the document caches.
    // @effect-diagnostics-next-line effect/globalTimers:off
    pendingValidationRequests[textDocument.uri] = setTimeout(() => {
      delete pendingValidationRequests[textDocument.uri];

      void validateTextDocument(textDocument);
    }, validationDelayMs);
  };

  const isValidationEnabled = (languageId: string, settings: Settings = globalSettings) => {
    const validationSettings = settings?.visualforce?.validate;
    if (validationSettings) {
      return (
        (languageId === 'css' && validationSettings.styles !== false) ||
        (languageId === 'javascript' && validationSettings.scripts !== false)
      );
    }
    return true;
  };

  const validateTextDocument = async (liveDocument: TextDocument) => {
    if (!runtime) {
      return;
    }
    const textDocument = snapshotDocument(liveDocument);
    const validation = await runtime.runPromiseExit(
      Effect.gen(function* () {
        const result: Diagnostic[] = [];
        if (textDocument.languageId === 'html' || textDocument.languageId === 'visualforce') {
          const modes = yield* languageModes.getAllModesInDocument(textDocument);
          const settings = yield* Effect.promise(() =>
            Promise.resolve(getDocumentSettings(textDocument, () => modes.some(m => !!m.doValidation)))
          );
          if (isCurrentSnapshot(textDocument)) {
            for (const mode of modes) {
              if (mode.doValidation && isValidationEnabled(mode.getId(), settings)) {
                pushAll(result, yield* mode.doValidation(textDocument, settings));
              }
            }
          }
        }
        return result;
      })
    );
    if (!runtime || !isCurrentSnapshot(textDocument)) {
      return;
    }
    if (Exit.isFailure(validation)) {
      throw Cause.squash(validation.cause);
    }
    await connection.sendDiagnostics({ uri: textDocument.uri, diagnostics: validation.value });
  };

  connection.onCompletion((textDocumentPosition: CompletionParams): Promise<CompletionList | CompletionItem[]> => {
    const document = getDocumentSnapshot(textDocumentPosition.textDocument.uri);
    return runtime.runPromise(
      Effect.gen(function* () {
        if (document) {
          const mode = yield* languageModes.getModeAtPosition(document, textDocumentPosition.position);
          if (mode?.doComplete) {
            if (mode.getId() !== 'html') {
              connection.telemetry.logEvent({
                key: 'html.embbedded.complete',
                value: { languageId: mode.getId() }
              });
            }
            const settings = yield* Effect.promise(() =>
              Promise.resolve(getDocumentSettings(document, () => mode.doComplete.length > 2))
            );
            if (isCurrentSnapshot(document)) {
              return yield* mode.doComplete(document, textDocumentPosition.position, settings);
            }
          }
        }
        return { isIncomplete: true, items: [] };
      })
    );
  });

  connection.onCompletionResolve((item: CompletionItem) => {
    const data = item.data;
    if (data?.languageId && data?.uri) {
      const mode = languageModes.getMode(data.languageId);
      const document = getDocumentSnapshot(data.uri);
      if (mode?.doResolve && document) {
        return runtime.runPromise(mode.doResolve(document, item));
      }
    }
    return item;
  });

  connection.onHover(textDocumentPosition => {
    const document = getDocumentSnapshot(textDocumentPosition.textDocument.uri);
    return document
      ? languageModes.getModeAtPosition(document, textDocumentPosition.position).pipe(
          Effect.flatMap(mode => mode?.doHover?.(document, textDocumentPosition.position) ?? Effect.succeed(null)),
          runtime.runPromise
        )
      : null;
  });

  connection.onDocumentHighlight(documentHighlightParams => {
    const document = getDocumentSnapshot(documentHighlightParams.textDocument.uri);
    return document
      ? languageModes.getModeAtPosition(document, documentHighlightParams.position).pipe(
          Effect.flatMap(
            mode => mode?.findDocumentHighlight?.(document, documentHighlightParams.position) ?? Effect.succeed([])
          ),
          runtime.runPromise
        )
      : [];
  });

  connection.onDefinition(definitionParams => {
    const document = getDocumentSnapshot(definitionParams.textDocument.uri);
    return document
      ? languageModes.getModeAtPosition(document, definitionParams.position).pipe(
          Effect.flatMap(mode => mode?.findDefinition?.(document, definitionParams.position) ?? Effect.succeed([])),
          runtime.runPromise
        )
      : [];
  });

  connection.onReferences(referenceParams => {
    const document = getDocumentSnapshot(referenceParams.textDocument.uri);
    return document
      ? languageModes.getModeAtPosition(document, referenceParams.position).pipe(
          Effect.flatMap(mode => mode?.findReferences?.(document, referenceParams.position) ?? Effect.succeed([])),
          runtime.runPromise
        )
      : [];
  });

  connection.onSignatureHelp((signatureHelpParms: TextDocumentPositionParams) => {
    const document = getDocumentSnapshot(signatureHelpParms.textDocument.uri);
    const empty: SignatureHelp = { activeSignature: 0, activeParameter: 0, signatures: [] };
    return document
      ? languageModes.getModeAtPosition(document, signatureHelpParms.position).pipe(
          Effect.flatMap(
            mode => mode?.doSignatureHelp?.(document, signatureHelpParms.position) ?? Effect.succeed(empty)
          ),
          Effect.map(result => result ?? empty),
          runtime.runPromise
        )
      : empty;
  });

  connection.onDocumentRangeFormatting(async formatParams => {
    const document = getDocumentSnapshot(formatParams.textDocument.uri);
    if (!document) {
      return [];
    }
    let settings = await getDocumentSettings(document, () => true);
    if (!runtime || !isCurrentSnapshot(document)) {
      return [];
    }
    if (!settings) {
      settings = globalSettings;
    }
    const unformattedTags: string = settings?.visualforce?.format?.unformatted ?? '';
    const enabledModes = {
      css: !unformattedTags.match(/\bstyle\b/),
      javascript: !unformattedTags.match(/\bscript\b/)
    };

    const edits = await runtime.runPromise(
      format(languageModes, document, formatParams.range, formatParams.options, settings, enabledModes)
    );
    return isCurrentSnapshot(document) ? edits : [];
  });

  const collectFromModes =
    <T>(run: (mode: LanguageMode) => Effect.Effect<T[]> | undefined) =>
    (document: DocumentSnapshot) =>
      languageModes.getAllModesInDocument(document).pipe(
        Effect.flatMap(modes => Effect.forEach(modes, mode => run(mode) ?? Effect.succeed<T[]>([]))),
        Effect.map(results => results.flatMap<T>(result => result ?? [])),
        runtime.runPromise
      );

  connection.onDocumentLinks(documentLinkParam => {
    const document = getDocumentSnapshot(documentLinkParam.textDocument.uri);
    if (!document) {
      return [];
    }
    const documentContext: DocumentContext = {
      resolveReference: (ref, base) => resolveReference(workspacePath, document.uri, ref, base)
    };
    return collectFromModes(mode => mode.findDocumentLinks?.(document, documentContext))(document);
  });

  connection.onDocumentSymbol(documentSymbolParms => {
    const document = getDocumentSnapshot(documentSymbolParms.textDocument.uri);
    return document ? collectFromModes(mode => mode.findDocumentSymbols?.(document))(document) : [];
  });

  connection.onRequest(DocumentColorRequest.type, (params: DocumentColorParams) => {
    const document = getDocumentSnapshot(params.textDocument.uri);
    if (!document) {
      throw new Error('Document not found');
    }
    return collectFromModes<ColorInformation>(mode => mode.findDocumentColors?.(document))(document);
  });

  connection.onRequest(ColorPresentationRequest.type, (params: ColorPresentationParams) => {
    const document = getDocumentSnapshot(params.textDocument.uri);
    if (!document) {
      throw new Error('Document not found');
    }
    return languageModes.getModeAtPosition(document, params.range.start).pipe(
      Effect.flatMap(mode => mode?.getColorPresentations?.(document, params) ?? Effect.succeed([])),
      runtime.runPromise
    );
  });

  connection.onRequest(TagCloseRequest.type, params => {
    const document = getDocumentSnapshot(params.textDocument.uri);
    const pos = params.position;
    return document && pos.character > 0
      ? languageModes.getModeAtPosition(document, Position.create(pos.line, pos.character - 1)).pipe(
          Effect.flatMap(mode => mode?.doAutoClose?.(document, pos) ?? Effect.succeed(null)),
          runtime.runPromise
        )
      : null;
  });
};
