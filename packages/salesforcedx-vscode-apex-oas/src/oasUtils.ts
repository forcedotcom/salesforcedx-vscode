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
import { JSONPath } from 'jsonpath-plus';
import type { OpenAPIV3 } from 'openapi-types';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { stringify } from 'yaml';
import { type EmbeddedOasYaml, getEmbeddedYamlRangeMapper } from './oas/embeddedYamlRanges';
import { OasDiagnosticsService } from './services/oasDiagnosticsService';

/** Creates Problems entries for standalone YAML or YAML embedded in an ESR. */
export const createProblemTabEntriesForOasDocument = Effect.fn('ApexOas.Diagnostics.createProblemTabEntries')(
  function* (fullPath: string, diagnostics: vscode.Diagnostic[], embedded?: EmbeddedOasYaml) {
    const uri = URI.file(fullPath);
    const mulesoftExtension = vscode.extensions.getExtension('salesforce.mule-dx-agentforce-api-component');
    yield* OasDiagnosticsService.use(service => service.replace(uri, []));
    if (mulesoftExtension?.isActive || diagnostics.length === 0) return;

    const mapRange = embedded === undefined ? undefined : yield* getEmbeddedYamlRangeMapper(embedded);
    const fileDiagnostics =
      mapRange === undefined
        ? diagnostics
        : diagnostics.map(({ range, message, severity }) => new vscode.Diagnostic(mapRange(range), message, severity));
    yield* OasDiagnosticsService.use(service => service.replace(uri, fileDiagnostics));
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

/** Cleans descriptions and serializes the YAML written to an External Service Registration. */
export const stringifyEsrSchemaYaml = (doc: OpenAPIV3.Document): string => {
  const cleaned = structuredClone(doc);
  const descriptionPaths = [
    '$.info.description',
    '$.paths[*][*].description',
    '$.paths[*].description',
    '$.paths[*][*].responses[*].description',
    '$.paths[*][*].parameters[*].description',
    '$.paths[*][*].requestBody.description',
    '$.components.schemas[*].description'
  ];
  descriptionPaths.forEach(jsonPath => {
    const items = JSONPath<{ description: string }[]>({ path: jsonPath, json: cleaned });
    items.forEach(item => {
      if (item && typeof item === 'object' && item.description) {
        item.description = item.description
          .replaceAll(/\r\n?/g, '\n')
          .replaceAll(/\n\s*\n/g, '\n')
          .replaceAll(/[ \t]+/g, ' ')
          .trim();
      }
    });
  });
  return stringify(cleaned, null, { singleQuote: false, doubleQuotedAsJSON: false, lineWidth: 80 });
};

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
