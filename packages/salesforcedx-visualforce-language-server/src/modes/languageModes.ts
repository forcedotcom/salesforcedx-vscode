/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import { type LanguageSettings } from 'vscode-css-languageservice';
import { type DocumentContext } from 'vscode-html-languageservice';
import { type ColorInformation, type ColorPresentation } from 'vscode-languageserver-protocol';
import { type TextDocument } from 'vscode-languageserver-textdocument';
import {
  type CompletionItem,
  type CompletionList,
  type Definition,
  type Diagnostic,
  type DocumentHighlight,
  type DocumentLink,
  type FormattingOptions,
  type Hover,
  type Location,
  type Position,
  type Range,
  type SignatureHelp,
  type SymbolInformation,
  type TextEdit
} from 'vscode-languageserver-types';
import { type DocumentSnapshot, forgetDocumentSnapshot } from '../documentSnapshot';
import { getLanguageModelCache } from '../languageModelCache';
import { getCSSMode } from './cssMode';
import { getDocumentRegions } from './embeddedSupport';
import { getHTMLMode } from './htmlMode';
import { getVisualforceHtmlLanguageService } from './visualforceHtmlLanguageService';

export type Settings = LanguageSettings & {
  css?: any;
  visualforce?: any;
  javascript?: any;
};

export type LanguageMode = {
  configure?: (options: Settings) => void;
  doValidation?: (document: DocumentSnapshot, settings?: Settings) => Effect.Effect<Diagnostic[]>;
  doComplete?: (document: DocumentSnapshot, position: Position, settings?: Settings) => Effect.Effect<CompletionList>;
  doResolve?: (document: DocumentSnapshot, item: CompletionItem) => Effect.Effect<CompletionItem>;
  doHover?: (document: DocumentSnapshot, position: Position) => Effect.Effect<Hover>;
  doSignatureHelp?: (document: DocumentSnapshot, position: Position) => Effect.Effect<SignatureHelp>;
  findDocumentHighlight?: (document: DocumentSnapshot, position: Position) => Effect.Effect<DocumentHighlight[]>;
  findDocumentSymbols?: (document: DocumentSnapshot) => Effect.Effect<SymbolInformation[]>;
  findDocumentLinks?: (document: DocumentSnapshot, documentContext: DocumentContext) => Effect.Effect<DocumentLink[]>;
  findDefinition?: (document: DocumentSnapshot, position: Position) => Effect.Effect<Definition>;
  findReferences?: (document: DocumentSnapshot, position: Position) => Effect.Effect<Location[]>;
  format?: (
    document: DocumentSnapshot,
    range: Range,
    options: FormattingOptions,
    settings: Settings
  ) => Effect.Effect<TextEdit[]>;
  findDocumentColors?: (document: DocumentSnapshot) => Effect.Effect<ColorInformation[]>;
  getColorPresentations?: (
    document: DocumentSnapshot,
    colorInfo: ColorInformation
  ) => Effect.Effect<ColorPresentation[]>;
  doAutoClose?: (document: DocumentSnapshot, position: Position) => Effect.Effect<string>;
  getId(): string;
  onDocumentRemoved(document: TextDocument): Effect.Effect<void>;
};

export const getLanguageModes = Effect.fnUntraced(function* (supportedLanguages: Record<string, boolean>) {
  const htmlLanguageService = getVisualforceHtmlLanguageService();
  const documentRegions = yield* getLanguageModelCache(document =>
    Effect.sync(() => getDocumentRegions(htmlLanguageService, document))
  );

  const modes: Record<string, LanguageMode> = {
    html: yield* getHTMLMode(htmlLanguageService)
  };
  if (supportedLanguages['css']) {
    modes['css'] = yield* getCSSMode(documentRegions);
  }
  // Build-time gate: `process.env.ESBUILD_PLATFORM !== 'web'` is replaced by esbuild's `define`, so the web
  // bundle collapses this branch to dead code and tree-shakes javascriptMode + its static `typescript` import
  // (typescript uses node fs and breaks in the browser). Node build keeps JS mode (literal true).
  // Keep the literal esbuild replaces to remove the Node mode from web bundles.
  // @effect-diagnostics-next-line processEnv:off
  if (supportedLanguages['javascript'] && process.env.ESBUILD_PLATFORM !== 'web') {
    const { getJavascriptMode } = yield* Effect.promise(() => import('./javascriptMode.js'));
    modes['javascript'] = yield* getJavascriptMode(documentRegions);
  }
  return {
    getModeAtPosition: (document: DocumentSnapshot, position: Position) =>
      documentRegions.get(document).pipe(Effect.map(regions => modes[regions.getLanguageAtPosition(position)])),
    getModesInRange: (document: DocumentSnapshot, range: Range) =>
      documentRegions.get(document).pipe(
        Effect.map(regions =>
          regions.getLanguageRanges(range).map(r => ({
            start: r.start,
            end: r.end,
            mode: modes[r.languageId],
            attributeValue: r.attributeValue
          }))
        )
      ),
    getAllModesInDocument: (document: DocumentSnapshot) =>
      documentRegions.get(document).pipe(
        Effect.map(regions =>
          regions
            .getLanguagesInDocument()
            .map(languageId => modes[languageId])
            .filter(isNotUndefined)
        )
      ),
    getAllModes: () => Object.values(modes),
    getMode: (languageId: string) => modes[languageId],
    onDocumentRemoved: (document: TextDocument) => {
      forgetDocumentSnapshot(document);
      return documentRegions
        .onDocumentRemoved(document)
        .pipe(
          Effect.andThen(
            Effect.forEach(Object.values(modes), mode => mode.onDocumentRemoved(document), { discard: true })
          )
        );
    }
  };
});

export type LanguageModes = Effect.Success<ReturnType<typeof getLanguageModes>>;
