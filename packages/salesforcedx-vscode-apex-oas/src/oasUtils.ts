/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/* eslint-disable @typescript-eslint/consistent-type-assertions */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Arr from 'effect/Array';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Iterable from 'effect/Iterable';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import type { OpenAPIV3 } from 'openapi-types';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { OasDiagnosticsService } from './services/oasDiagnosticsService';

const getLineStarts = (text: string) => [0, ...Array.from(text.matchAll(/\n/g), match => match.index + 1)];

const xmlEntities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

const getEmbeddedYamlRangeMapper = Effect.fn('ApexOas.Diagnostics.getEmbeddedYamlRangeMapper')(function* (
  registrationXml: string
) {
  const schema = yield* Stream.make(registrationXml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ positions: true })),
    Stream.mapAccum(
      () => 0,
      (depth, event) => {
        if (event._tag === 'StartElement') return [depth + 1, depth === 1 && event.name === 'schema' ? [event] : []];
        return [event._tag === 'EndElement' ? depth - 1 : depth, []];
      }
    ),
    Stream.runHead
  );
  if (Option.isNone(schema) || schema.value.line === undefined || schema.value.column === undefined) return undefined;

  const xml = registrationXml.replace(/^\uFEFF/, '').replaceAll(/\r\n?/g, '\n');
  const xmlLineStarts = getLineStarts(xml);
  const schemaStart = xmlLineStarts[schema.value.line - 1] + schema.value.column - 1;
  const prefix = /^<schema(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(xml.slice(schemaStart))?.[0];
  if (!prefix) return undefined;
  const bodyStart = schemaStart + prefix.length;

  // Revalidation accepts a text-only schema. Keep the raw spans for its text, CDATA, and references.
  const tokens = xml
    .slice(bodyStart)
    .matchAll(
      /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<|(&(?:#(x[\da-fA-F]+|\d+)|amp|lt|gt|quot|apos);)|([^<&]+)/g
    );
  const [yamlLength, chunks] = Arr.mapAccum(
    Iterable.takeWhile(tokens, ([raw]) => raw !== '<'),
    0,
    (yamlStart, token) => {
      const [raw, cdata, entity, numeric, literal] = token;
      const text =
        numeric !== undefined
          ? String.fromCodePoint(Number(numeric.startsWith('x') ? `0${numeric}` : numeric))
          : (cdata ?? literal ?? xmlEntities[entity] ?? '');
      const xmlStart = bodyStart + token.index + (cdata === undefined ? 0 : '<![CDATA['.length);
      return [yamlStart + text.length, { yamlStart, text, xmlStart, xmlEnd: xmlStart + (cdata ?? raw).length }];
    }
  );
  const textChunks = chunks.filter(chunk => chunk.text.length > 0);
  const yamlLineStarts = getLineStarts(textChunks.map(chunk => chunk.text).join(''));

  const xmlPositionAt = (offset: number) => {
    const line = xmlLineStarts.findLastIndex(lineStart => lineStart <= offset);
    return new vscode.Position(line, offset - xmlLineStarts[line]);
  };

  const toXmlPosition = (position: vscode.Position, isEnd: boolean) => {
    const yamlOffset = Math.min(yamlLength, (yamlLineStarts[position.line] ?? yamlLength) + position.character);
    // At a gap (e.g. a CDATA delimiter), a start belongs to the next chunk and an end to the previous one.
    const chunk = textChunks.findLast(
      ({ yamlStart }) => yamlStart < yamlOffset || (!isEnd && yamlStart === yamlOffset)
    );
    if (chunk === undefined) return xmlPositionAt(textChunks[0]?.xmlStart ?? bodyStart);

    const offsetInChunk = yamlOffset - chunk.yamlStart;
    if (chunk.xmlEnd - chunk.xmlStart === chunk.text.length) return xmlPositionAt(chunk.xmlStart + offsetInChunk);

    // A reference occupies one raw span, even when it decodes to a UTF-16 surrogate pair.
    return xmlPositionAt(isEnd || offsetInChunk === chunk.text.length ? chunk.xmlEnd : chunk.xmlStart);
  };

  return (range: vscode.Range) => {
    const start = toXmlPosition(range.start, false);
    return new vscode.Range(start, range.isEmpty ? start : toXmlPosition(range.end, true));
  };
});

/** Creates Problems entries, mapping embedded YAML ranges into the registration XML. */
export const createProblemTabEntriesForOasDocument = Effect.fn('ApexOas.Diagnostics.createProblemTabEntries')(
  function* (fullPath: string, yamlDiagnostics: vscode.Diagnostic[], registrationXml: string | undefined) {
    const uri = URI.file(fullPath);
    const toXmlRange = registrationXml === undefined ? undefined : yield* getEmbeddedYamlRangeMapper(registrationXml);

    const diagnostics =
      toXmlRange === undefined
        ? yamlDiagnostics
        : yamlDiagnostics.map(
            result => new vscode.Diagnostic(toXmlRange(result.range), result.message, result.severity)
          );

    const mulesoftExtension = vscode.extensions.getExtension('salesforce.mule-dx-agentforce-api-component');
    yield* OasDiagnosticsService.use(service => service.replace(uri, []));
    if (!mulesoftExtension?.isActive) {
      yield* OasDiagnosticsService.use(service => service.replace(uri, diagnostics));
    }
  }
);

/**
 * Detects ESR decomposition by inspecting the SDR registry's ExternalServiceRegistration type.
 * When `decomposeExternalServiceRegistrationBeta` preset is enabled (via sfdx-project.json
 * sourceBehaviorOptions), the registry entry gains `children` and `strategies.decomposition === 'topLevel'`.
 * Source: node_modules/@salesforce/source-deploy-retrieve/.../decomposeExternalServiceRegistrationBeta.json
 */
export const checkIfESRIsDecomposed = Effect.fn('ApexOas.checkIfESRIsDecomposed')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const registryAccess = yield* api.v2.services.MetadataRegistryService.use(service => service.getRegistryAccess());
  return yield* Effect.try(() => {
    const esrType = registryAccess.getTypeByName('ExternalServiceRegistration');
    return Boolean(esrType.children) || esrType.strategies?.decomposition === 'topLevel';
  }).pipe(Effect.catch(() => Effect.succeed(false)));
});

/**
 * Parses an OAS document from a JSON string.
 * @param {string} doc - The JSON string representing the OAS document.
 * @returns {OpenAPIV3.Document} - The parsed OAS document.
 */
export const parseOASDocFromJson = (doc: string): OpenAPIV3.Document => JSON.parse(doc) as OpenAPIV3.Document;

/**
 * Summarizes diagnostics by severity.
 * @param {vscode.Diagnostic[]} diagnostics - The diagnostics to summarize.
 * @returns {number[]} - An array with counts of diagnostics by severity.
 */
export const summarizeDiagnostics = (diagnostics: vscode.Diagnostic[]): number[] =>
  diagnostics.reduce(
    (acc, cur) => {
      acc[cur.severity] += 1;
      acc[acc.length - 1] += 1; // [error, warning, info, hint, total]
      return acc;
    },
    [0, 0, 0, 0, 0]
  );

export const getCurrentTimestamp = Effect.fn('getCurrentTimestamp')(function* () {
  const now = yield* DateTime.now.pipe(Effect.map(DateTime.toDateUtc));
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const year = now.getFullYear();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${month}${day}${year}_${hours}${minutes}${seconds}`;
});
