/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SymbolKind, type DocumentSymbol, type Range } from 'vscode-languageserver-protocol';
import type { URI } from 'vscode-uri';

export type OasSourceToken = {
  readonly line: number;
  readonly character: number;
  readonly length: number;
  readonly tokenType: string;
  readonly tokenModifiers: readonly string[];
};

type OasAnnotation = {
  readonly name: string;
  readonly parameters: Readonly<Record<string, string>>;
  readonly range: Range;
};
type OasDeclarationModifiers = {
  readonly visibility: 'global' | 'public' | 'private' | 'protected' | 'default';
  readonly isStatic: boolean;
  readonly isConstructor: boolean;
};
export type OasMethodContext = {
  readonly name: string;
  readonly annotations: readonly OasAnnotation[];
  readonly symbol: DocumentSymbol;
  readonly modifiers: OasDeclarationModifiers;
};
export type OasClassContext = {
  readonly name: string;
  readonly annotations: readonly OasAnnotation[];
  readonly symbol: DocumentSymbol;
  readonly modifiers: OasDeclarationModifiers;
};
export type OasSourceAnalysis = {
  readonly resourceUri: URI;
  readonly text: string;
  readonly classContext: OasClassContext;
  readonly methods: readonly OasMethodContext[];
};

const offsetAt = (text: string, line: number, character: number) =>
  text.split('\n').slice(0, line).join('\n').length + (line > 0 ? 1 : 0) + character;
const tokenText = (text: string, token: OasSourceToken) =>
  text.slice(offsetAt(text, token.line, token.character), offsetAt(text, token.line, token.character) + token.length);
const isBefore = (
  left: { readonly line: number; readonly character: number },
  right: { readonly line: number; readonly character: number }
) => left.line < right.line || (left.line === right.line && left.character < right.character);

const annotationsBefore = (
  text: string,
  tokens: readonly OasSourceToken[],
  token: OasSourceToken,
  previousDeclarationEnd?: { readonly line: number; readonly character: number }
) =>
  tokens
    .filter(
      candidate =>
        candidate.tokenType === 'decorator' &&
        isBefore(candidate, token) &&
        (!previousDeclarationEnd || isBefore(previousDeclarationEnd, candidate))
    )
    .map(candidate => ({
      name: tokenText(text, candidate),
      parameters: {},
      range: {
        start: { line: candidate.line, character: candidate.character },
        end: { line: candidate.line, character: candidate.character + candidate.length }
      }
    }));

/** Builds OAS-local declaration metadata from parser-recognized token locations. */
export const analyzeApexSource = (
  resourceUri: URI,
  text: string,
  tokens: readonly OasSourceToken[],
  symbols: readonly DocumentSymbol[]
): OasSourceAnalysis | undefined => {
  const classSymbol = symbols.find(symbol => symbol.kind === SymbolKind.Class);
  if (!classSymbol) return undefined;
  const declaration = tokens.find(token => token.tokenType === 'class' && token.tokenModifiers.includes('declaration'));
  if (!declaration) return undefined;
  const classContext: OasClassContext = {
    name: tokenText(text, declaration),
    annotations: annotationsBefore(text, tokens, declaration),
    symbol: classSymbol,
    modifiers: { visibility: 'default', isStatic: false, isConstructor: false }
  };
  const methods = (classSymbol.children ?? []).flatMap((symbol, index, children) => {
    if (symbol.kind !== SymbolKind.Method && symbol.kind !== SymbolKind.Constructor) return [];
    const token = tokens.find(
      candidate =>
        candidate.tokenType === 'method' &&
        candidate.tokenModifiers.includes('declaration') &&
        candidate.line >= symbol.selectionRange.start.line &&
        candidate.line <= symbol.selectionRange.end.line
    );
    return token
      ? [
          {
            name: tokenText(text, token),
            annotations: annotationsBefore(text, tokens, token, children[index - 1]?.range.end),
            symbol,
            modifiers: {
              visibility: 'default' as const,
              isStatic: token.tokenModifiers.includes('static'),
              isConstructor: symbol.kind === SymbolKind.Constructor
            }
          }
        ]
      : [];
  });
  return { resourceUri, text, classContext, methods };
};
