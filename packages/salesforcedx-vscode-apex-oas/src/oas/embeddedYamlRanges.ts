/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Iterable from 'effect/Iterable';
import * as Option from 'effect/Option';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Stream from 'effect/Stream';
import * as vscode from 'vscode';
import { TextDocument } from 'vscode-languageserver-textdocument';

export type EmbeddedOasYaml = { xml: string; yaml: string };

const getSchemaTag = (xml: string) =>
  Stream.make(xml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ positions: true, maxTokenSize: Infinity })),
    Stream.mapAccum(
      () => 0,
      (depth, event) => {
        if (event._tag === 'StartElement') return [depth + 1, depth === 1 && event.name === 'schema' ? [event] : []];
        return [event._tag === 'EndElement' ? depth - 1 : depth, []];
      }
    ),
    Stream.runHead,
    Effect.map(Option.getOrUndefined)
  );

/** Maps ranges from the decoded `<schema>` YAML to the original XML. */
export const getEmbeddedYamlRangeMapper = Effect.fn('ApexOas.Diagnostics.getEmbeddedYamlRangeMapper')(function* ({
  xml,
  yaml
}: EmbeddedOasYaml) {
  const schema = yield* getSchemaTag(xml);
  if (isUndefined(schema?.line) || isUndefined(schema.column)) return undefined;

  const xmlDocument = TextDocument.create('untitled:registration.xml', 'xml', 0, xml);
  const tagStart = xmlDocument.offsetAt({ line: schema.line - 1, character: schema.column - 1 });
  // Locate the end of the opening tag, allowing quoted attribute values to contain '>'.
  const openingTag = xml.slice(tagStart).match(/^<schema(?:[^"'<>]|"[^"]*"|'[^']*')*>/)?.[0];
  if (isUndefined(openingTag)) return undefined;

  const bodyStart = tagStart + openingTag.length;
  const content = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|([^<]+)/gy;
  content.lastIndex = bodyStart;
  // Skip XML markup and record the raw span of each decoded UTF-16 code unit.
  const spans = Array.from(
    Iterable.flatMap(xml.matchAll(content), ({ 1: cdata, 2: text, index }) => {
      if (isUndefined(cdata) && isUndefined(text)) return [];
      const textStart = isUndefined(cdata) ? index : index + '<![CDATA['.length;
      const tokens = isUndefined(cdata) ? /(&(?:#x([\da-fA-F]+)|#(\d+)|[a-z]+);)|\r\n|[^&\r]+|\r/g : /\r\n|[^\r]+|\r/g;
      return Iterable.flatMap(
        (cdata ?? text).matchAll(tokens),
        ({ 0: token, 1: reference, 2: hex, 3: decimal, index: tokenIndex }) => {
          const start = textStart + tokenIndex;
          if (isNotUndefined(reference) || token === '\r\n') {
            const span = { start, end: start + token.length };
            const codePoint = isUndefined(hex) ? Number(decimal) : Number.parseInt(hex, 16);
            return codePoint > 65_535 ? [span, span] : [span];
          }
          return Array.from({ length: token.length }, (_, offset) => ({
            start: start + offset,
            end: start + offset + 1
          }));
        }
      );
    })
  );

  const yamlDocument = TextDocument.create('untitled:schema.yaml', 'yaml', 0, yaml);
  const xmlPosition = (offset: number) => {
    const { line, character } = xmlDocument.positionAt(offset);
    return new vscode.Position(line, character);
  };

  return ({ start, end }: vscode.Range): vscode.Range => {
    const first = yamlDocument.offsetAt(start);
    const last = yamlDocument.offsetAt(end);
    const xmlStart = spans[first]?.start ?? spans.at(-1)?.end ?? bodyStart;
    // At a CDATA or comment boundary, an exclusive end belongs to the preceding character.
    const xmlEnd = first === last ? xmlStart : (spans[last - 1]?.end ?? xmlStart);
    return new vscode.Range(xmlPosition(xmlStart), xmlPosition(xmlEnd));
  };
});
