/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SymbolKind, type DocumentSymbol } from 'vscode-languageserver-protocol';
import { URI } from 'vscode-uri';
import { analyzeApexSource, type OasSourceToken } from '../../../src/oas/apexSourceMetadata';

const method = (name: string, line: number): DocumentSymbol => ({
  name,
  kind: SymbolKind.Method,
  range: { start: { line, character: 0 }, end: { line: line + 2, character: 1 } },
  selectionRange: { start: { line, character: 21 }, end: { line, character: 21 + name.length } }
});

describe('analyzeApexSource', () => {
  it('extracts multi-line declaration names and only attached annotations', () => {
    const text = [
      'public class Example {',
      '  @AuraEnabled',
      '  public static void enabled() {}',
      '  public static void helper() {}',
      '}'
    ].join('\n');
    const tokens: OasSourceToken[] = [
      { line: 0, character: 13, length: 7, tokenType: 'class', tokenModifiers: ['declaration'] },
      { line: 1, character: 3, length: 11, tokenType: 'decorator', tokenModifiers: [] },
      { line: 2, character: 21, length: 7, tokenType: 'method', tokenModifiers: ['declaration', 'static'] },
      { line: 3, character: 21, length: 6, tokenType: 'method', tokenModifiers: ['declaration', 'static'] }
    ];
    const result = analyzeApexSource(URI.file('/Example.cls'), text, tokens, [
      {
        name: 'Example',
        kind: SymbolKind.Class,
        range: { start: { line: 0, character: 0 }, end: { line: 4, character: 1 } },
        selectionRange: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
        children: [method('enabled', 2), method('helper', 3)]
      }
    ]);

    expect(result?.classContext.name).toBe('Example');
    expect(result?.methods).toMatchObject([
      { name: 'enabled', annotations: [{ name: 'AuraEnabled' }] },
      { name: 'helper', annotations: [] }
    ]);
  });
});
