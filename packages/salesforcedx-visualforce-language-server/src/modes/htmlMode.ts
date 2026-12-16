/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Effect from 'effect/Effect';
import {
  type DocumentContext,
  type HTMLFormatConfiguration,
  type LanguageService as HTMLLanguageService
} from 'vscode-html-languageservice';
import { type Position, type Range, type FormattingOptions } from 'vscode-languageserver-types';
import { type DocumentSnapshot } from '../documentSnapshot';
import { getLanguageModelCache } from '../languageModelCache';
import { type LanguageMode, type Settings } from './languageModes';

export const getHTMLMode = Effect.fnUntraced(function* (htmlLanguageService: HTMLLanguageService) {
  let globalSettings: Settings = {};
  const htmlDocuments = yield* getLanguageModelCache(document =>
    Effect.sync(() => htmlLanguageService.parseHTMLDocument(document))
  );
  return {
    getId: () => 'html',
    configure: (options: any) => {
      globalSettings = options;
    },
    doComplete: (document: DocumentSnapshot, position: Position, settings: Settings = globalSettings) => {
      const options = settings?.visualforce?.suggest;
      const doAutoComplete = settings?.visualforce?.autoClosingTags;
      if (doAutoComplete) {
        options.hideAutoCompleteProposals = true;
      }
      return htmlDocuments
        .get(document)
        .pipe(Effect.map(html => htmlLanguageService.doComplete(document, position, html, options)));
    },
    doHover: (document: DocumentSnapshot, position: Position) =>
      htmlDocuments.get(document).pipe(Effect.map(html => htmlLanguageService.doHover(document, position, html))),
    findDocumentHighlight: (document: DocumentSnapshot, position: Position) =>
      htmlDocuments
        .get(document)
        .pipe(Effect.map(html => htmlLanguageService.findDocumentHighlights(document, position, html))),
    findDocumentLinks: (document: DocumentSnapshot, documentContext: DocumentContext) =>
      Effect.sync(() => htmlLanguageService.findDocumentLinks(document, documentContext)),
    findDocumentSymbols: (document: DocumentSnapshot) =>
      htmlDocuments.get(document).pipe(Effect.map(html => htmlLanguageService.findDocumentSymbols(document, html))),
    format: (
      document: DocumentSnapshot,
      range: Range,
      formatParams: FormattingOptions,
      settings: Settings = globalSettings
    ) =>
      Effect.sync(() => {
        const formatSettings: HTMLFormatConfiguration = settings?.visualforce?.format ?? {};

        formatSettings.contentUnformatted = formatSettings.contentUnformatted
          ? `${formatSettings.contentUnformatted},script`
          : 'script';
        return htmlLanguageService.format(document, range, { ...formatParams, ...formatSettings });
      }),
    doAutoClose: (document: DocumentSnapshot, position: Position) => {
      const offset = document.offsetAt(position);
      const text = document.getText();
      if (offset > 0 && text.charAt(offset - 1).match(/[>\/]/g)) {
        return htmlDocuments
          .get(document)
          .pipe(Effect.map(html => htmlLanguageService.doTagComplete(document, position, html)));
      }
      return Effect.succeed(null);
    },
    onDocumentRemoved: htmlDocuments.onDocumentRemoved
  } satisfies LanguageMode;
});
