/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { TagInfo } from './attributeInfo';
import type { AuraMarkupConfiguration } from './configuration';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import { TokenType, type LanguageService, type Node } from 'vscode-html-languageservice';
import type { Location, Position } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

export type CustomTag = TagInfo & { file: string; definition: Location; rootTag?: string };
export const markupNodes = (roots: readonly Node[]): Node[] =>
  roots.flatMap(node => [node, ...markupNodes(node.children)]);

// URI.parse treats scheme-less input as file: paths. HTML references need native URL resolution instead.
export const resolveMarkupLink =
  (base: string) =>
  (reference: string): string | undefined =>
    URL.canParse(reference, base) ? new URL(reference, base).toString() : undefined;

export const containsUri =
  (root: string) =>
  (uri: string): boolean => {
    const folder = URI.parse(root);
    const target = URI.parse(uri);
    return (
      folder.scheme === target.scheme &&
      folder.authority === target.authority &&
      target.path.startsWith(`${folder.path.replace(/\/$/, '')}/`)
    );
  };

/** Scanner offsets cover both opening and closing tag names, never attribute values. */
export const auraReferenceAt = (html: LanguageService) => (doc: TextDocument, position: Position) => {
  const offset = doc.offsetAt(position);
  const node = html.parseHTMLDocument(doc).findNodeAt(offset);
  if (offset >= (node.startTagEnd ?? node.end) && offset < (node.endTagStart ?? node.end)) return undefined;
  const scanner = html.createScanner(
    doc.getText(),
    isNotUndefined(node.endTagStart) && offset >= node.endTagStart ? node.endTagStart : node.start
  );
  const scan = (
    tag?: string,
    attribute?: string
  ): { name: string; interface: boolean; location: Location } | undefined => {
    const token = scanner.scan();
    if (token === TokenType.EOS || scanner.getTokenOffset() > offset) return;
    const start = scanner.getTokenOffset();
    const text = scanner.getTokenText();
    const location = (from: number, length: number): Location => ({
      uri: doc.uri,
      range: {
        start: doc.positionAt(from),
        end: doc.positionAt(from + length)
      }
    });
    if (token === TokenType.StartTag || token === TokenType.EndTag) {
      if (offset >= start && offset < start + text.length)
        return { name: text, interface: false, location: location(start, text.length) };
      return scan(text);
    }
    if (token === TokenType.AttributeName) return scan(tag, text);
    if (
      token === TokenType.AttributeValue &&
      attribute === 'implements' &&
      (tag === 'aura:component' || tag === 'aura:application')
    ) {
      const match = [...text.matchAll(/(?:^['"]?|,)\s*([\w-]+:[\w-]+)\s*(?=,|['"]?$)/g)]
        .map(item => ({
          name: item[1],
          start: start + item.index + item[0].indexOf(item[1])
        }))
        .find(item => offset >= item.start && offset < item.start + item.name.length);
      if (isNotUndefined(match))
        return { name: match.name, interface: true, location: location(match.start, match.name.length) };
    }
    return scan(tag, attribute);
  };
  return scan();
};

/** Prefer the requesting document's namespace root; ambiguous cross-project names have no definition. */
export const customTagForReference =
  (roots: AuraMarkupConfiguration['auraNamespaceRoots']) =>
  (tags: readonly CustomTag[], docUri: string, name: string, isInterface: boolean): CustomTag | undefined => {
    const candidates = tags.filter(
      tag =>
        tag.name === name &&
        (isInterface
          ? tag.rootTag === 'aura:interface'
          : tag.rootTag === 'aura:component' || tag.rootTag === 'aura:application')
    );
    const root = roots.filter(item => containsUri(item.uri)(docUri)).toSorted((a, b) => b.uri.length - a.uri.length)[0];
    const local = isUndefined(root) ? [] : candidates.filter(tag => containsUri(root.uri)(tag.file));
    return local.length === 1 ? local[0] : candidates.length === 1 ? candidates[0] : undefined;
  };
