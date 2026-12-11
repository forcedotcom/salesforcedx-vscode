/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { AttributeInfo } from './attributeInfo';
import * as Array from 'effect/Array';
import * as Option from 'effect/Option';
import { isNotUndefined, isString, isUndefined } from 'effect/Predicate';
import { decodeXML } from 'entities/decode';
import { TokenType, type LanguageService } from 'vscode-html-languageservice';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeValueRule, declaredAttributeLiteralRule } from './attributeValueSchemas';
import { literalOwnerRequirement, scopedAttributeReference } from './scopedAttributeReferences';

// XML whitespace is normalized before character references; source ranges still use the untouched raw value.
// https://www.w3.org/TR/xml/#AVNormalize
const decodeAttributeLiteral = (value: string) => decodeXML(value.replaceAll(/\r\n|[\r\n\t]/g, ' '));

// Read the complete opening tag once so contextual schemas work when type follows option.
const tagLiterals = (html: LanguageService) => (text: string, start: number) => {
  const scanner = html.createScanner(text, start);
  return new Map(
    Array.unfold<string | undefined, readonly [string, string | undefined] | undefined>(undefined, attribute => {
      const token = scanner.scan();
      if ([TokenType.EOS, TokenType.StartTagClose, TokenType.StartTagSelfClose].includes(token)) return Option.none();
      if (token === TokenType.AttributeName)
        return Option.some([[scanner.getTokenText(), undefined] as const, scanner.getTokenText()] as const);
      const value = scanner.getTokenText();
      return Option.some([
        token === TokenType.AttributeValue && isNotUndefined(attribute) && /^(['"])[\s\S]*\1$/.test(value)
          ? ([attribute, decodeAttributeLiteral(value.slice(1, -1))] as const)
          : undefined,
        attribute
      ] as const);
    }).filter(isNotUndefined)
  );
};

export const auraAttributeValues = (tag: string, attribute: string) =>
  attributeValueRule(tag, attribute)?.values.map(name => ({
    name,
    description:
      name === 'VALUE' ? 'Framework event type. Public events normally use COMPONENT or APPLICATION.' : undefined
  })) ?? [];

/** Diagnose only completed, nonempty literals; bindings and partially typed values remain quiet. */
export const markupDiagnostics =
  (html: LanguageService, attributeType?: (tag: string, attribute: string) => AttributeInfo['type']) =>
  (doc: TextDocument): Diagnostic[] => {
    const scanner = html.createScanner(doc.getText());
    const tree = html.parseHTMLDocument(doc);
    return Array.unfold<
      {
        tag?: string;
        attribute?: string;
        literals?: ReadonlyMap<string, string | undefined>;
        ancestors: readonly string[];
        contextComplete?: boolean;
      },
      Diagnostic[]
    >({ ancestors: [] }, state => {
      const token = scanner.scan();
      if (token === TokenType.EOS) return Option.none();
      const text = scanner.getTokenText();
      if (token === TokenType.StartTagClose && isNotUndefined(state.tag))
        return Option.some([[], { ...state, ancestors: [...state.ancestors, state.tag] }]);
      if (token === TokenType.EndTag) {
        const index = state.ancestors.lastIndexOf(text);
        return Option.some([[], index < 0 ? state : { ...state, ancestors: state.ancestors.slice(0, index) }]);
      }
      if (token === TokenType.StartTag) {
        const node = tree.findNodeAt(scanner.getTokenOffset());
        const childAttributes = node.children
          .filter(child => child.tag?.toLowerCase() === 'aura:set')
          .flatMap(child => {
            const attribute = child.attributes?.attribute;
            return isString(attribute) && /^(['"])[\s\S]*\1$/.test(attribute)
              ? [[decodeAttributeLiteral(attribute.slice(1, -1)), undefined] as const]
              : [];
          });
        const literals = new Map([
          ...childAttributes,
          ...tagLiterals(html)(doc.getText(), scanner.getTokenOffset() - 1)
        ]);
        const contextComplete =
          isNotUndefined(node.endTagStart) ||
          (isNotUndefined(node.startTagEnd) && doc.getText().slice(node.start, node.startTagEnd).endsWith('/>'));
        const missing = literalOwnerRequirement(text, literals, contextComplete)?.error(text) ?? Option.none();
        return Option.some([
          Option.isNone(missing)
            ? []
            : [
                {
                  range: {
                    start: doc.positionAt(scanner.getTokenOffset()),
                    end: doc.positionAt(scanner.getTokenEnd())
                  },
                  source: 'Aura',
                  severity: DiagnosticSeverity.Error,
                  code: 'aura-attribute-value',
                  message: missing.value
                }
              ],
          {
            tag: text,
            ancestors: state.ancestors,
            literals,
            contextComplete
          }
        ]);
      }
      if (token === TokenType.AttributeName) return Option.some([[], { ...state, attribute: text }]);
      if (token !== TokenType.AttributeValue) return Option.some([[], state]);
      const scopedRule = isNotUndefined(state.attribute)
        ? scopedAttributeReference(decodeAttributeLiteral)(
            tree.findNodeAt(scanner.getTokenOffset()),
            state.attribute,
            state.contextComplete !== false,
            doc.getText()
          )
        : undefined;
      const builtinRule =
        scopedRule ??
        (isNotUndefined(state.tag) && isNotUndefined(state.attribute)
          ? attributeValueRule(
              state.tag,
              state.attribute,
              state.literals,
              state.ancestors.at(-1),
              state.contextComplete
            )
          : undefined);
      const parentTag = state.ancestors.at(-1);
      const targetAttribute = state.literals?.get('attribute');
      const customType =
        state.tag === 'aura:set' &&
        state.attribute === 'value' &&
        isNotUndefined(parentTag) &&
        isNotUndefined(targetAttribute)
          ? attributeType?.(parentTag, targetAttribute)
          : isNotUndefined(state.tag) && isNotUndefined(state.attribute)
            ? attributeType?.(state.tag, state.attribute)
            : undefined;
      const rule =
        builtinRule ??
        (isNotUndefined(state.tag) && isNotUndefined(state.attribute)
          ? declaredAttributeLiteralRule(customType)(state.tag, state.attribute)
          : undefined);
      const rawValue = text.slice(1, -1);
      if (isUndefined(rule) || !/^(['"])[\s\S]*\1$/.test(text) || rawValue.length === 0)
        return Option.some([[], state]);
      const value = decodeAttributeLiteral(rawValue);
      if (/\{[!#]/.test(value)) return Option.some([[], state]);
      const start = scanner.getTokenOffset() + 1;
      const error = rule.error(value);
      return Option.some([
        Option.isNone(error)
          ? []
          : [
              {
                range: { start: doc.positionAt(start), end: doc.positionAt(start + rawValue.length) },
                severity: DiagnosticSeverity.Error,
                source: 'Aura',
                code: rule.code,
                message: `Invalid ${state.attribute} value '${value}'. ${error.value}`
              }
            ],
        state
      ]);
    }).flat();
  };
