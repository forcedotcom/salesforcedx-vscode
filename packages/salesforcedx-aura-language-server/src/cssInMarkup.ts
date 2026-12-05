/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as HashSet from 'effect/HashSet';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import { getCSSLanguageService } from 'vscode-css-languageservice';
import { getDefaultHTMLDataProvider, TokenType, type LanguageService } from 'vscode-html-languageservice';
import type { Diagnostic } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { markupNodes } from './auraReferences';

const css = getCSSLanguageService();
const htmlTagNames = HashSet.fromIterable(
  getDefaultHTMLDataProvider()
    .provideTags()
    .map(tag => tag.name)
);

/** Validate literal HTML CSS only. Namespaced component attributes are not HTML style declarations. */
export const cssInMarkup =
  (html: LanguageService) =>
  (doc: TextDocument): Diagnostic[] => {
    const text = doc.getText();
    const validate = (start: number, end: number, inline: boolean): Diagnostic[] => {
      const content = text.slice(start, end);
      // Entity decoding changes offsets; Aura expressions are not CSS. Neither is a static CSS literal.
      if (content.includes('&') || content.includes('{!') || content.includes('{#')) return [];
      const prefix = inline ? 'a{' : '';
      const embedded = TextDocument.create(doc.uri, 'css', doc.version, `${prefix}${content}${inline ? '}' : ''}`);
      return css.doValidation(embedded, css.parseStylesheet(embedded)).flatMap(diagnostic => {
        const from = embedded.offsetAt(diagnostic.range.start) - prefix.length;
        const to = embedded.offsetAt(diagnostic.range.end) - prefix.length;
        // These declaration errors point at our closing brace because the literal ends before
        // the missing colon/value. Report that meaningful insertion point, not the wrapper.
        const missingDeclarationAtEnd =
          inline &&
          from === content.length &&
          to === content.length + 1 &&
          (diagnostic.code === 'css-colonexpected' || diagnostic.code === 'css-propertyvalueexpected');
        return from < 0 || to < from || (to > content.length && !missingDeclarationAtEnd)
          ? []
          : [
              {
                ...diagnostic,
                source: 'Aura CSS',
                range: {
                  start: doc.positionAt(start + from),
                  end: doc.positionAt(missingDeclarationAtEnd ? end : start + to)
                }
              }
            ];
      });
    };
    return markupNodes(html.parseHTMLDocument(doc).roots).flatMap(node => {
      if (isUndefined(node.tag) || !HashSet.has(htmlTagNames, node.tag)) return [];
      if (node.tag === 'style' && isNotUndefined(node.startTagEnd) && isNotUndefined(node.endTagStart)) {
        return validate(node.startTagEnd, node.endTagStart, false);
      }
      const scanner = html.createScanner(text, node.start);
      const scan = (attribute?: string): Diagnostic[] => {
        const token = scanner.scan();
        if (token === TokenType.EOS || token === TokenType.StartTagClose || token === TokenType.StartTagSelfClose)
          return [];
        if (token === TokenType.AttributeName) return scan(scanner.getTokenText());
        const value = scanner.getTokenText();
        if (token === TokenType.AttributeValue && attribute === 'style' && /^(['"])[\s\S]*\1$/.test(value)) {
          return [...validate(scanner.getTokenOffset() + 1, scanner.getTokenEnd() - 1, true), ...scan()];
        }
        return scan(attribute);
      };
      return scan();
    });
  };
