/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Effect from 'effect/Effect';
import {
  type CompilerOptions,
  createLanguageService,
  displayPartsToString,
  flattenDiagnosticMessageText,
  type FormatCodeOptions,
  getDefaultLibFilePath,
  IndentStyle,
  type LanguageServiceHost,
  ModuleResolutionKind,
  type NavigationBarItem,
  ScriptKind,
  ScriptTarget,
  sys,
  HighlightSpanKind,
  ScriptElementKind
} from 'typescript';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import {
  type CompletionItem,
  CompletionItemKind,
  type CompletionList,
  type Diagnostic,
  DiagnosticSeverity,
  type DocumentHighlight,
  DocumentHighlightKind,
  type FormattingOptions,
  type Hover,
  MarkedString,
  type ParameterInformation,
  Position,
  Range,
  type SignatureHelp,
  type SignatureInformation,
  type SymbolInformation,
  SymbolKind,
  TextEdit
} from 'vscode-languageserver-types';
import { type DocumentSnapshot } from '../documentSnapshot';
import { getLanguageModelCache, type LanguageModelCache } from '../languageModelCache';
import { getWordAtText, isWhitespaceOnly, repeat, startsWith } from '../utils/strings';
import { type HTMLDocumentRegions } from './embeddedSupport';
import { type LanguageMode, type Settings } from './languageModes';

const FILE_NAME = 'vscode://javascript/1'; // the same 'file' is used for all contents
const JS_WORD_REGEX = /(-?\d*\.\d\w*)|([^\`\~\!\@\#\%\^\&\*\(\)\-\=\+\[\{\]\}\\\|\;\:\'\"\,\.\<\>\/\?\s]+)/g;

export const getJavascriptMode = Effect.fnUntraced(function* (
  documentRegions: LanguageModelCache<HTMLDocumentRegions>
) {
  const jsDocuments = yield* getLanguageModelCache(document =>
    documentRegions.get(document).pipe(Effect.map(regions => regions.getEmbeddedDocument('javascript')))
  );

  const compilerOptions: CompilerOptions = {
    allowNonTsExtensions: true,
    allowJs: true,
    lib: ['lib.es6.d.ts'],
    target: ScriptTarget.Latest,
    moduleResolution: ModuleResolutionKind.Classic
  };
  let currentTextDocument: TextDocument;
  let currentLiveDocument: TextDocument;
  let scriptFileVersion = 0;
  const updateCurrentTextDocument = (source: DocumentSnapshot, doc: TextDocument) => {
    if (doc !== currentTextDocument) {
      currentTextDocument = doc;
      currentLiveDocument = source.liveDocument;
      scriptFileVersion++;
    }
  };

  const host: LanguageServiceHost = {
    getCompilationSettings: () => compilerOptions,
    getScriptFileNames: () => [FILE_NAME],
    getScriptKind: () => ScriptKind.JS,
    getScriptVersion: (fileName: string) => {
      if (fileName === FILE_NAME) {
        return String(scriptFileVersion);
      }
      return '1';
    },
    getScriptSnapshot: (fileName: string) => {
      let text = '';
      if (startsWith(fileName, 'vscode:')) {
        if (fileName === FILE_NAME) {
          text = currentTextDocument.getText();
        }
      } else {
        text = sys.readFile(fileName) || '';
      }
      return {
        getText: (start, end) => text.substring(start, end),
        getLength: () => text.length,
        getChangeRange: () => void 0
      };
    },
    getCurrentDirectory: () => '',
    getDefaultLibFileName: options => getDefaultLibFilePath(options),
    readFile: (path: string, encoding?: string): string => sys.readFile(path, encoding),
    fileExists: (path: string): boolean => sys.fileExists(path)
  };
  const jsLanguageService = yield* Effect.acquireRelease(
    Effect.sync(() => createLanguageService(host)),
    service =>
      Effect.sync(() => {
        currentTextDocument = undefined;
        currentLiveDocument = undefined;
        service.dispose();
      })
  );

  let globalSettings: Settings = {};

  return {
    getId: () => 'javascript',
    configure: (options: any) => {
      globalSettings = options;
    },
    doValidation: Effect.fnUntraced(function* (document: DocumentSnapshot) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const syntaxDiagnostics = jsLanguageService.getSyntacticDiagnostics(FILE_NAME);
      const semanticDiagnostics = jsLanguageService.getSemanticDiagnostics(FILE_NAME);
      return syntaxDiagnostics.concat(semanticDiagnostics).map(
        (diag): Diagnostic => ({
          range: convertRange(currentTextDocument, diag),
          severity: DiagnosticSeverity.Error,
          message: flattenDiagnosticMessageText(diag.messageText, '\n')
        })
      );
    }),
    doComplete: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const offset = currentTextDocument.offsetAt(position);
      const completions = jsLanguageService.getCompletionsAtPosition(FILE_NAME, offset, {
        includeExternalModuleExports: false
      });
      if (!completions) {
        return { isIncomplete: false, items: [] };
      }
      const replaceRange = convertRange(
        currentTextDocument,
        getWordAtText(currentTextDocument.getText(), offset, JS_WORD_REGEX)
      );
      return {
        isIncomplete: false,
        items: completions.entries.map(entry => ({
          uri: document.uri,
          position,
          label: entry.name,
          sortText: entry.sortText,
          kind: convertKind(entry.kind),
          textEdit: TextEdit.replace(replaceRange, entry.name),
          data: {
            // data used for resolving item details (see 'doResolve')
            languageId: 'javascript',
            uri: document.uri,
            offset
          }
        }))
      } satisfies CompletionList;
    }),
    doResolve: Effect.fnUntraced(function* (document: DocumentSnapshot, item: CompletionItem) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const details = jsLanguageService.getCompletionEntryDetails(
        FILE_NAME,
        item.data.offset,
        item.label,
        undefined,
        undefined,
        undefined,
        undefined
      );
      if (details) {
        item.detail = displayPartsToString(details.displayParts);
        item.documentation = displayPartsToString(details.documentation);
        delete item.data;
      }
      return item;
    }),
    doHover: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const info = jsLanguageService.getQuickInfoAtPosition(FILE_NAME, currentTextDocument.offsetAt(position));
      if (info) {
        const contents = displayPartsToString(info.displayParts);
        return {
          range: convertRange(currentTextDocument, info.textSpan),
          contents: MarkedString.fromPlainText(contents)
        } satisfies Hover;
      }
      return null;
    }),
    doSignatureHelp: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const signHelp = jsLanguageService.getSignatureHelpItems(
        FILE_NAME,
        currentTextDocument.offsetAt(position),
        undefined
      );
      if (signHelp) {
        const ret: SignatureHelp = {
          activeSignature: signHelp.selectedItemIndex,
          activeParameter: signHelp.argumentIndex,
          signatures: []
        };
        signHelp.items.forEach(item => {
          const signature: SignatureInformation = {
            label: '',
            documentation: null,
            parameters: []
          };

          signature.label += displayPartsToString(item.prefixDisplayParts);
          item.parameters.forEach((p, i, a) => {
            const label = displayPartsToString(p.displayParts);
            const parameter: ParameterInformation = {
              label,
              documentation: displayPartsToString(p.documentation)
            };
            signature.label += label;
            signature.parameters.push(parameter);
            if (i < a.length - 1) {
              signature.label += displayPartsToString(item.separatorDisplayParts);
            }
          });
          signature.label += displayPartsToString(item.suffixDisplayParts);
          ret.signatures.push(signature);
        });
        return ret;
      }
      return null;
    }),
    findDocumentHighlight: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const highlights = jsLanguageService.getDocumentHighlights(FILE_NAME, currentTextDocument.offsetAt(position), [
        FILE_NAME,
        document.uri
      ]);

      if (highlights?.length > 0) {
        // Only one file to search above so there should only be one result
        return highlights[0].highlightSpans.map(
          (entry): DocumentHighlight => ({
            range: convertRange(currentTextDocument, entry.textSpan),
            kind:
              entry.kind === HighlightSpanKind.writtenReference
                ? DocumentHighlightKind.Write
                : DocumentHighlightKind.Text
          })
        );
      }
      return null;
    }),
    findDocumentSymbols: Effect.fnUntraced(function* (document: DocumentSnapshot) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const items = jsLanguageService.getNavigationBarItems(FILE_NAME);
      if (items) {
        const result: SymbolInformation[] = [];
        const existing = {};
        const collectSymbols = (item: NavigationBarItem, containerLabel?: string) => {
          const sig = item.text + item.kind + item.spans[0].start;
          if (item.kind !== ScriptElementKind.scriptElement && !existing[sig]) {
            const symbol: SymbolInformation = {
              name: item.text,
              kind: convertSymbolKind(item.kind),
              location: {
                uri: document.uri,
                range: convertRange(currentTextDocument, item.spans[0])
              },
              containerName: containerLabel
            };
            existing[sig] = true;
            result.push(symbol);
            // eslint-disable-next-line no-param-reassign
            containerLabel = item.text;
          }

          if (item.childItems && item.childItems.length > 0) {
            for (const child of item.childItems) {
              collectSymbols(child, containerLabel);
            }
          }
        };

        items.filter(item => item.text).forEach(item => collectSymbols(item));
        return result;
      }
      return null;
    }),
    findDefinition: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const definition = jsLanguageService.getDefinitionAtPosition(FILE_NAME, currentTextDocument.offsetAt(position));
      if (definition) {
        return definition
          .filter(d => d.fileName === FILE_NAME && d.name)
          .map(d => ({
            uri: document.uri,
            range: convertRange(currentTextDocument, d.textSpan)
          }));
      }
      return null;
    }),
    findReferences: Effect.fnUntraced(function* (document: DocumentSnapshot, position: Position) {
      updateCurrentTextDocument(document, yield* jsDocuments.get(document));
      const references = jsLanguageService.getReferencesAtPosition(FILE_NAME, currentTextDocument.offsetAt(position));
      if (references) {
        return references
          .filter(d => d.fileName === FILE_NAME)
          .map(d => ({
            uri: document.uri,
            range: convertRange(currentTextDocument, d.textSpan)
          }));
      }
      return null;
    }),
    format: Effect.fnUntraced(function* (
      document: DocumentSnapshot,
      range: Range,
      formatParams: FormattingOptions,
      settings: Settings = globalSettings
    ) {
      const regions = yield* documentRegions.get(document);
      updateCurrentTextDocument(document, regions.getEmbeddedDocument('javascript', true));

      const formatterSettings = settings?.javascript?.format;

      const initialIndentLevel = computeInitialIndent(document, range, formatParams);
      const formatSettings = convertOptions(formatParams, formatterSettings, initialIndentLevel + 1);
      const start = currentTextDocument.offsetAt(range.start);
      let end = currentTextDocument.offsetAt(range.end);
      let lastLineRange = null;
      if (
        range.end.character === 0 ||
        isWhitespaceOnly(currentTextDocument.getText().substr(end - range.end.character, range.end.character))
      ) {
        end -= range.end.character;
        lastLineRange = Range.create(Position.create(range.end.line, 0), range.end);
      }
      const edits = jsLanguageService.getFormattingEditsForRange(FILE_NAME, start, end, formatSettings);
      if (edits) {
        const result: TextEdit[] = [];
        for (const edit of edits) {
          if (edit.span.start >= start && edit.span.start + edit.span.length <= end) {
            result.push({
              range: convertRange(currentTextDocument, edit.span),
              newText: edit.newText
            });
          }
        }
        if (lastLineRange) {
          result.push({
            range: lastLineRange,
            newText: generateIndent(initialIndentLevel, formatParams)
          });
        }
        return result;
      }
      return null;
    }),
    onDocumentRemoved: (document: TextDocument) =>
      jsDocuments.onDocumentRemoved(document).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (currentLiveDocument === document) {
              currentTextDocument = undefined;
              currentLiveDocument = undefined;
            }
          })
        )
      )
  } satisfies LanguageMode;
});

const convertRange = (document: TextDocument, span: { start: number; length: number }): Range => {
  const startPosition = document.positionAt(span.start);
  const endPosition = document.positionAt(span.start + span.length);
  return Range.create(startPosition, endPosition);
};

const convertKind = (kind: string): CompletionItemKind => {
  switch (kind) {
    case 'primitive type':
    case 'keyword':
      return CompletionItemKind.Keyword;
    case 'var':
    case 'local var':
      return CompletionItemKind.Variable;
    case 'property':
    case 'getter':
    case 'setter':
      return CompletionItemKind.Field;
    case 'function':
    case 'method':
    case 'construct':
    case 'call':
    case 'index':
      return CompletionItemKind.Function;
    case 'enum':
      return CompletionItemKind.Enum;
    case 'module':
      return CompletionItemKind.Module;
    case 'class':
      return CompletionItemKind.Class;
    case 'interface':
      return CompletionItemKind.Interface;
    case 'warning':
      return CompletionItemKind.File;
  }

  return CompletionItemKind.Property;
};

const convertSymbolKind = (kind: string): SymbolKind => {
  switch (kind) {
    case 'var':
    case 'local var':
    case 'const':
      return SymbolKind.Variable;
    case 'function':
    case 'local function':
      return SymbolKind.Function;
    case 'enum':
      return SymbolKind.Enum;
    case 'module':
      return SymbolKind.Module;
    case 'class':
      return SymbolKind.Class;
    case 'interface':
      return SymbolKind.Interface;
    case 'method':
      return SymbolKind.Method;
    case 'property':
    case 'getter':
    case 'setter':
      return SymbolKind.Property;
  }
  return SymbolKind.Variable;
};

const convertOptions = (
  options: FormattingOptions,
  formatSettings: any,
  initialIndentLevel: number
): FormatCodeOptions => ({
  ConvertTabsToSpaces: options.insertSpaces,
  TabSize: options.tabSize,
  IndentSize: options.tabSize,
  IndentStyle: IndentStyle.Smart,
  NewLineCharacter: '\n',
  BaseIndentSize: options.tabSize * initialIndentLevel,
  InsertSpaceAfterCommaDelimiter: Boolean(!formatSettings || formatSettings.insertSpaceAfterCommaDelimiter),
  InsertSpaceAfterSemicolonInForStatements: Boolean(
    !formatSettings || formatSettings.insertSpaceAfterSemicolonInForStatements
  ),
  InsertSpaceBeforeAndAfterBinaryOperators: Boolean(
    !formatSettings || formatSettings.insertSpaceBeforeAndAfterBinaryOperators
  ),
  InsertSpaceAfterKeywordsInControlFlowStatements: Boolean(
    !formatSettings || formatSettings.insertSpaceAfterKeywordsInControlFlowStatements
  ),
  InsertSpaceAfterFunctionKeywordForAnonymousFunctions: Boolean(
    !formatSettings || formatSettings.insertSpaceAfterFunctionKeywordForAnonymousFunctions
  ),
  InsertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis: Boolean(
    formatSettings?.insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis
  ),
  InsertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets: Boolean(
    formatSettings?.insertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets
  ),
  InsertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: Boolean(
    formatSettings?.insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces
  ),
  InsertSpaceAfterOpeningAndBeforeClosingTemplateStringBraces: Boolean(
    formatSettings?.insertSpaceAfterOpeningAndBeforeClosingTemplateStringBraces
  ),
  PlaceOpenBraceOnNewLineForControlBlocks: Boolean(formatSettings?.placeOpenBraceOnNewLineForFunctions),
  PlaceOpenBraceOnNewLineForFunctions: Boolean(formatSettings?.placeOpenBraceOnNewLineForControlBlocks)
});

const computeInitialIndent = (document: TextDocument, range: Range, options: FormattingOptions) => {
  const lineStart = document.offsetAt(Position.create(range.start.line, 0));
  const content = document.getText();

  let i = lineStart;
  let nChars = 0;
  const tabSize = options.tabSize || 4;
  while (i < content.length) {
    const ch = content.charAt(i);
    if (ch === ' ') {
      nChars++;
    } else if (ch === '\t') {
      nChars += tabSize;
    } else {
      break;
    }
    i++;
  }
  return Math.floor(nChars / tabSize);
};

const generateIndent = (level: number, options: FormattingOptions) =>
  options.insertSpaces ? repeat(' ', level * options.tabSize) : repeat('\t', level);
