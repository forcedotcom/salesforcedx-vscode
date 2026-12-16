/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Effect from 'effect/Effect';
import { getCSSLanguageService } from 'vscode-css-languageservice';
import { type ColorInformation } from 'vscode-languageserver-protocol';
import type { Position } from 'vscode-languageserver-types';
import { type DocumentSnapshot } from '../documentSnapshot';
import { getLanguageModelCache, type LanguageModelCache } from '../languageModelCache';
import { CSS_STYLE_RULE, type HTMLDocumentRegions } from './embeddedSupport';
import { type LanguageMode, type Settings } from './languageModes';

export const getCSSMode = Effect.fnUntraced(function* (documentRegions: LanguageModelCache<HTMLDocumentRegions>) {
  const cssLanguageService = getCSSLanguageService();
  const cssDocuments = yield* getLanguageModelCache(document =>
    documentRegions.get(document).pipe(
      Effect.map(regions => {
        const embedded = regions.getEmbeddedDocument('css');
        return { embedded, stylesheet: cssLanguageService.parseStylesheet(embedded) };
      })
    )
  );

  return {
    getId: () => 'css',
    configure: (options: Settings) => {
      cssLanguageService.configure(options?.css);
    },
    doValidation: (document: DocumentSnapshot, settings: Settings) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) => cssLanguageService.doValidation(embedded, stylesheet, settings?.css))
        ),
    doComplete: (document: DocumentSnapshot, position: Position) =>
      cssDocuments
        .get(document)
        .pipe(Effect.map(({ embedded, stylesheet }) => cssLanguageService.doComplete(embedded, position, stylesheet))),
    doHover: (document: DocumentSnapshot, position: Position) =>
      cssDocuments
        .get(document)
        .pipe(Effect.map(({ embedded, stylesheet }) => cssLanguageService.doHover(embedded, position, stylesheet))),
    findDocumentHighlight: (document: DocumentSnapshot, position: Position) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) =>
            cssLanguageService.findDocumentHighlights(embedded, position, stylesheet)
          )
        ),
    findDocumentSymbols: (document: DocumentSnapshot) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) =>
            cssLanguageService
              .findDocumentSymbols(embedded, stylesheet)
              .filter(s => s.name && s.name !== CSS_STYLE_RULE)
          )
        ),
    findDefinition: (document: DocumentSnapshot, position: Position) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) => cssLanguageService.findDefinition(embedded, position, stylesheet))
        ),
    findReferences: (document: DocumentSnapshot, position: Position) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) => cssLanguageService.findReferences(embedded, position, stylesheet))
        ),
    findDocumentColors: (document: DocumentSnapshot) =>
      cssDocuments
        .get(document)
        .pipe(Effect.map(({ embedded, stylesheet }) => cssLanguageService.findDocumentColors(embedded, stylesheet))),
    getColorPresentations: (document: DocumentSnapshot, colorInfo: ColorInformation) =>
      cssDocuments
        .get(document)
        .pipe(
          Effect.map(({ embedded, stylesheet }) =>
            cssLanguageService.getColorPresentations(embedded, stylesheet, colorInfo.color, colorInfo.range)
          )
        ),
    onDocumentRemoved: cssDocuments.onDocumentRemoved
  } satisfies LanguageMode;
});
