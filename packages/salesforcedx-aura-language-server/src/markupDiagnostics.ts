/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Array from 'effect/Array';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { decodeXML } from 'entities/decode';
import { TokenType, type LanguageService } from 'vscode-html-languageservice';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';

const AuraEventTypeSchema = Schema.Literal('COMPONENT', 'APPLICATION', 'VALUE');
const FormattedNumberStyleSchema = Schema.Literal('decimal', 'currency', 'percent');
const attributeEnums = [
  {
    tag: 'aura:event',
    attribute: 'type',
    values: AuraEventTypeSchema.literals,
    isValid: Schema.is(AuraEventTypeSchema),
    normalize: (text: string) => text.toUpperCase(),
    code: 'aura-event-type'
  },
  {
    tag: 'lightning:formattedNumber',
    attribute: 'style',
    values: FormattedNumberStyleSchema.literals,
    isValid: Schema.is(FormattedNumberStyleSchema),
    normalize: (text: string) => text,
    code: 'aura-formatted-number-style'
  }
] as const;

export const auraAttributeValues = (tag: string, attribute: string) =>
  attributeEnums
    .find(item => item.tag.toLowerCase() === tag.toLowerCase() && item.attribute === attribute)
    ?.values.map(name => ({
      name,
      description:
        name === 'VALUE' ? 'Framework event type. Public events normally use COMPONENT or APPLICATION.' : undefined
    })) ?? [];

/** Diagnose only completed, nonempty literals; bindings and partially typed values remain quiet. */
export const markupDiagnostics =
  (html: LanguageService) =>
  (doc: TextDocument): Diagnostic[] => {
    const scanner = html.createScanner(doc.getText());
    return Array.unfold<{ tag?: string; attribute?: string }, Diagnostic[]>({}, state => {
      const token = scanner.scan();
      if (token === TokenType.EOS) return Option.none();
      const text = scanner.getTokenText();
      if (token === TokenType.StartTag) return Option.some([[], { tag: text }]);
      if (token === TokenType.AttributeName) return Option.some([[], { ...state, attribute: text }]);
      if (token !== TokenType.AttributeValue) return Option.some([[], state]);
      const rule = attributeEnums.find(
        item => item.tag.toLowerCase() === state.tag?.toLowerCase() && item.attribute === state.attribute
      );
      const rawValue = text.slice(1, -1);
      if (isUndefined(rule) || !/^(['"])[\s\S]*\1$/.test(text) || rawValue.length === 0)
        return Option.some([[], state]);
      const value = decodeXML(rawValue);
      if (value.includes('{')) return Option.some([[], state]);
      const start = scanner.getTokenOffset() + 1;
      return Option.some([
        rule.isValid(rule.normalize(value))
          ? []
          : [
              {
                range: { start: doc.positionAt(start), end: doc.positionAt(start + rawValue.length) },
                severity: DiagnosticSeverity.Error,
                source: 'Aura',
                code: rule.code,
                message: `Invalid ${state.attribute} value '${value}'. Expected ${rule.values.join(', ')}.`
              }
            ],
        state
      ]);
    }).flat();
  };
