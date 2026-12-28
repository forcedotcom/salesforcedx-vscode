/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Stream from 'effect/Stream';
import type { Position } from 'vscode';
import { LineCounter } from 'yaml';

type LineAndCharacter = Pick<Position, 'line' | 'character'>;

const countLines = (text: string): LineCounter => {
  const lines = new LineCounter();
  lines.addNewLine(0);
  Array.from(text.matchAll(/\r\n?|\n/g)).forEach(newline => lines.addNewLine(newline.index + newline[0].length));
  return lines;
};

const xmlEntities = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['apos', "'"],
  ['quot', '"']
]);

const mapSchemaTextPositions = (xml: string, xmlLines: LineCounter, schemaStart: number) => {
  // XML has already been parsed. Read the raw spellings of text and entities up to the closing tag.
  const schemaText =
    /([^<&]+)|<!\[CDATA\[([\s\S]*?)\]\]>|&(?:(amp|lt|gt|apos|quot)|#x([\da-fA-F]+)|#(\d+));|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/gy;
  schemaText.lastIndex = schemaStart;
  const textSpans = Array.from(xml.matchAll(schemaText), match => {
    const [raw, literal, cdata, entity, hex, decimal] = match;
    const text =
      literal ??
      cdata ??
      xmlEntities.get(entity) ??
      (hex ? String.fromCodePoint(parseInt(hex, 16)) : decimal ? String.fromCodePoint(Number(decimal)) : undefined);
    if (!text) return undefined;
    const xmlStart = match.index + (cdata === undefined ? 0 : '<![CDATA['.length);
    const xmlEnd = xmlStart + (cdata === undefined ? raw.length : cdata.length);
    return { text, xmlStart, xmlEnd };
  }).filter(isNotUndefined);
  const [yamlLength, spans] = Arr.mapAccum(textSpans, 0, (yamlStart, span) => {
    const yamlEnd = yamlStart + span.text.length;
    return [yamlEnd, { ...span, yamlStart, yamlEnd }];
  });
  const yamlLines = countLines(spans.map(({ text }) => text).join(''));
  const positionAt = (xmlOffset: number): LineAndCharacter => {
    const { line, col } = xmlLines.linePos(xmlOffset);
    return { line: line - 1, character: col - 1 };
  };

  return (position: LineAndCharacter, isEnd = false): LineAndCharacter => {
    const offset = (yamlLines.lineStarts[position.line] ?? yamlLength) + position.character;
    // At skipped XML markup, a range start belongs to the next text span and an end to the previous one.
    const span = spans.find(({ yamlEnd }) => (isEnd ? offset <= yamlEnd : offset < yamlEnd));
    if (!span) return positionAt(spans.at(-1)?.xmlEnd ?? schemaStart);
    const width = offset - span.yamlStart;
    if (span.xmlEnd - span.xmlStart !== span.yamlEnd - span.yamlStart && width > 0) {
      return positionAt(isEnd ? span.xmlEnd : span.xmlStart);
    }
    return positionAt(span.xmlStart + width);
  };
};

export const getEmbeddedSchemaPosition = (source: string) => {
  const xml = source.replaceAll(/\r\n?/g, '\n');
  return Stream.make(xml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ positions: true, maxTokenSize: Infinity })),
    Stream.mapAccum(
      () => 0,
      (depth, event) => {
        if (event._tag === 'StartElement') {
          return [depth + 1, depth === 1 && event.name === 'schema' ? [event] : []];
        }
        return [event._tag === 'EndElement' ? depth - 1 : depth, []];
      }
    ),
    Stream.runHead,
    Effect.map(
      Option.flatMap(({ line, column }) => {
        if (line === undefined || column === undefined) return Option.none();
        const xmlLines = countLines(xml);
        const tagStart = xmlLines.lineStarts[line - 1] + column - 1;
        const openingTag = /^<schema(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(xml.slice(tagStart));
        return openingTag
          ? Option.some(mapSchemaTextPositions(xml, xmlLines, tagStart + openingTag[0].length))
          : Option.none();
      })
    ),
    Effect.map(Option.getOrUndefined)
  );
};
