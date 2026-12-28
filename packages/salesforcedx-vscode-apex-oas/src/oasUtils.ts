/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/* eslint-disable @typescript-eslint/consistent-type-assertions */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import type { OpenAPIV3 } from 'openapi-types';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { parse as yamlParse } from 'yaml';
import { type ProcessorInputOutput } from './oas/documentProcessorPipeline/processorStep';
import { OasDiagnosticsService } from './services/oasDiagnosticsService';

const getEmbeddedYamlStart = Effect.fn('ApexOas.Diagnostics.getEmbeddedYamlStart')(function* (xml: string) {
  const schema = yield* Stream.make(xml).pipe(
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
  if (schema?.line === undefined || schema.column === undefined) return undefined;

  const lines = xml.split(/\r\n?|\n/);
  const [firstLine, ...remainingLines] = lines.slice(schema.line - 1);
  // Locate the end of the opening tag, allowing quoted attribute values to contain '>'.
  const openingTag = [firstLine.slice(schema.column - 1), ...remainingLines]
    .join('\n')
    .match(/^<schema(?:[^"'<>]|"[^"]*"|'[^']*')*>/)?.[0];
  if (openingTag === undefined) return undefined;

  const tagLines = openingTag.split('\n');
  return tagLines.length === 1
    ? new vscode.Position(schema.line - 1, schema.column - 1 + openingTag.length)
    : new vscode.Position(schema.line + tagLines.length - 2, openingTag.length - openingTag.lastIndexOf('\n') - 1);
});

/** Creates Problems entries for standalone YAML or YAML embedded in an ESR. */
export const createProblemTabEntriesForOasDocument = Effect.fn('ApexOas.Diagnostics.createProblemTabEntries')(
  function* (fullPath: string, processedOasResult: ProcessorInputOutput, embeddedXml?: string) {
    const uri = URI.file(fullPath);
    const mulesoftExtension = vscode.extensions.getExtension('salesforce.mule-dx-agentforce-api-component');
    yield* OasDiagnosticsService.use(service => service.replace(uri, []));
    if (mulesoftExtension?.isActive || processedOasResult.errors.length === 0) return;

    const yamlStart = embeddedXml === undefined ? undefined : yield* getEmbeddedYamlStart(embeddedXml);
    const lineOffset = yamlStart?.line ?? 0;
    const firstLineColumn = yamlStart?.character ?? 0;

    const adjustErrors = processedOasResult.errors.map(result => {
      const { start, end } = result.range;
      const range = new vscode.Range(
        start.line + lineOffset,
        start.character + (start.line === 0 ? firstLineColumn : 0),
        end.line + lineOffset,
        end.character + (end.line === 0 ? firstLineColumn : 0)
      );
      return new vscode.Diagnostic(range, result.message, result.severity);
    });
    yield* OasDiagnosticsService.use(service => service.replace(uri, adjustErrors));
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
 * Parses an OAS document from a YAML string.
 * @param {string} doc - The YAML string representing the OAS document.
 * @returns {OpenAPIV3.Document} - The parsed OAS document.
 */
export const parseOASDocFromYaml = (doc: string): OpenAPIV3.Document => yamlParse(doc) as OpenAPIV3.Document;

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
