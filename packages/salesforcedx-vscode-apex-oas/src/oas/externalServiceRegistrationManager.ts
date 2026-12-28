/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ProcessorInputOutput } from './documentProcessorPipeline/processorStep';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import { isNotUndefined } from 'effect/Predicate';
import * as Stream from 'effect/Stream';
import { JSONPath } from 'jsonpath-plus';
import * as path from 'node:path';
import type { OpenAPIV3 } from 'openapi-types';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { stringify } from 'yaml';
import { OasGenerationFailed } from '../errors';
import { nls } from '../messages/nls';
import { createProblemTabEntriesForOasDocument, getCurrentTimestamp } from '../oasUtils';
import { OasUiService } from '../services/oasUiService';
import { validateOasYaml } from './documentProcessorPipeline/oasValidationStep';
import { externalServiceRegistrationElementName, type ApexOASInfo, type ExternalServiceOperation } from './schemas';

/** @ExportTaggedError */
export class EsrPathResolutionFailed extends Data.TaggedError('EsrPathResolutionFailed')<{
  readonly message: string;
}> {}

export type FullPath = [originalPath: string, newPath: string];

export type EsrContext = {
  isESRDecomposed: boolean;
  oasSpec: OpenAPIV3.Document;
  overwrite: boolean;
  originalPath: string;
  newPath: string;
  providerType: 'AuraEnabled';
};

/** Type guard to check if an object is an OpenAPI OperationObject */
const isOperationObject = (op: unknown): op is OpenAPIV3.OperationObject =>
  typeof op === 'object' && op !== null && 'operationId' in op;

/**
 * Writes the OAS spec to the YAML file alongside the ESR XML.
 */
export const buildESRYaml = Effect.fn('ApexOas.Esr.buildESRYaml')(function* (esrXmlPath: string, safeOasSpec: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const esrYamlPath = replaceXmlToYaml(esrXmlPath);
  yield* api.v2.services.FsService.use(service => service.writeFile(esrYamlPath, safeOasSpec));
});

/**
 * Cleans a description string by normalizing newlines and whitespace.
 * @param description The description to clean
 * @returns A cleaned description string
 */
const cleanDescription = (description: string): string =>
  // First normalize newlines to \n and clean up excessive whitespace
  description
    .replaceAll('\r\n', '\n') // Normalize Windows line endings
    .replaceAll('\r', '\n') // Normalize Mac line endings
    .replaceAll(/\n\s*\n/g, '\n') // Replace multiple newlines with single newline
    .replaceAll(/[ \t]+/g, ' ') // Replace multiple spaces/tabs with single space
    .trim();

/**
 * Cleans the OpenAPI document by processing description fields and other string values.
 * @param doc The OpenAPI document to clean
 * @returns A cleaned copy of the document
 */
const cleanOasDocument = (doc: OpenAPIV3.Document): OpenAPIV3.Document => {
  const cleaned: OpenAPIV3.Document = structuredClone(doc); // Deep clone the document

  // Clean all description fields in the document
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
        item.description = cleanDescription(item.description);
      }
    });
  });
  return cleaned;
};

const serializeOasSpec = (oasSpec: OpenAPIV3.Document): string =>
  stringify(cleanOasDocument(oasSpec), null, {
    singleQuote: false, // Disable single quotes entirely
    doubleQuotedAsJSON: false,
    lineWidth: 80 // Wrap at 80 characters
  });

/**
 * Handles the scenario where an ESR file already exists.
 * @returns A string indicating the user's choice: 'overwrite', 'merge', or 'cancel'.
 */
export const handleExistingESR = async (): Promise<string> =>
  (await vscode.window.showWarningMessage(
    nls.localize('file_exists'),
    { modal: true },
    nls.localize('overwrite'),
    nls.localize('merge')
  )) ?? 'cancel';

export const getFolderForArtifact = Effect.fn('ApexOas.Esr.getFolderForArtifact')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const registryAccess = yield* api.v2.services.MetadataRegistryService.use(service =>
    service.getRegistryAccess()
  ).pipe(
    Effect.mapError(
      cause => new EsrPathResolutionFailed({ message: `${nls.localize('registry_access_failed')}: ${String(cause)}` })
    )
  );
  const esrDefaultDirectoryName = yield* Effect.try({
    try: () => registryAccess.getTypeByName('ExternalServiceRegistration').directoryName,
    catch: cause =>
      new EsrPathResolutionFailed({ message: `${nls.localize('registry_access_failed')}: ${String(cause)}` })
  });
  if (!esrDefaultDirectoryName) return undefined;
  const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow()).pipe(
    Effect.mapError(
      cause => new EsrPathResolutionFailed({ message: `${nls.localize('no_folder_selected')}: ${String(cause)}` })
    )
  );
  const defaultESRFolder = path.join(workspaceInfo.fsPath, 'force-app', 'main', 'default', esrDefaultDirectoryName);
  const folderUri = yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt: nls.localize('select_folder_for_oas'),
      value: defaultESRFolder
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));
  return path.resolve(folderUri);
});

/**
 * Checks if the ESR file already exists and prompts the user on what to do.
 * @param filename
 * @returns Promise<[string, string, boolean]> - [className.externalServiceRegistration-meta.xml, the file name of the generated ESR, a boolean indicating if the file already exists]
 */
export const pathExists = Effect.fn('ApexOas.Esr.pathExists')(function* (filename: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  // Step 1: Prompt for Folder
  const folder = yield* getFolderForArtifact();
  if (!folder) {
    return yield* new EsrPathResolutionFailed({ message: nls.localize('no_folder_selected') });
  }
  // Step 2: Verify folder exists and if not create it
  yield* fsService
    .createDirectory(folder)
    .pipe(Effect.mapError(cause => new EsrPathResolutionFailed({ message: String(cause) })));

  // Step 3: Check if File Exists
  const fullPath = path.join(folder, filename);
  const exists = yield* fsService.fileOrFolderExists(fullPath);
  if (exists) {
    const whatToDo = (yield* OasUiService.use(service => service.chooseExistingEsrAction())) ?? 'cancel';
    if (whatToDo === 'cancel') {
      return yield* new EsrPathResolutionFailed({ message: nls.localize('operation_cancelled') });
    }
    if (whatToDo === nls.localize('merge')) {
      const currentTimestamp = yield* getCurrentTimestamp();
      const namePart = path.basename(filename, '.externalServiceRegistration-meta.xml');
      const newFileName = `${namePart}_${currentTimestamp}.externalServiceRegistration-meta.xml`;
      const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service =>
        service.getWorkspaceInfoOrThrow()
      ).pipe(Effect.mapError(cause => new EsrPathResolutionFailed({ message: String(cause) })));
      const esrFilesForMergeFolder = path.join(workspaceInfo.fsPath, 'esr_files_for_merge');
      yield* fsService
        .createDirectory(esrFilesForMergeFolder)
        .pipe(Effect.mapError(cause => new EsrPathResolutionFailed({ message: String(cause) })));
      const newFullPath = path.join(esrFilesForMergeFolder, newFileName);
      const mergeResult: FullPath = [fullPath, newFullPath];
      return mergeResult;
    }
  }
  const result: FullPath = [fullPath, fullPath];
  return result;
});

export const extractInfoProperties = (oasSpec: OpenAPIV3.Document): ApexOASInfo => ({
  description: oasSpec.info?.description ?? ''
});

export const getOperationsFromYaml = (oasSpec: OpenAPIV3.Document): ExternalServiceOperation[] =>
  Object.entries(oasSpec.paths ?? {})
    .flatMap(([, pathItem]) => {
      if (!pathItem || typeof pathItem !== 'object') return [];
      return Object.entries(pathItem).map(([, operation]) =>
        isOperationObject(operation) && operation.operationId
          ? { name: operation.operationId, active: true }
          : undefined
      );
    })
    .filter(isNotUndefined);

const textElement = (name: string, text: string): Xml.Element => ({ name, attributes: {}, children: [text] });

const createRegistration = (ctx: EsrContext, description: string, className: string, yaml: string): Xml.Element => ({
  name: externalServiceRegistrationElementName,
  attributes: { xmlns: 'http://soap.sforce.com/2006/04/metadata' },
  children: [
    textElement('description', description),
    textElement('label', className),
    ...(ctx.isESRDecomposed ? [] : [textElement('schema', yaml)]),
    textElement('schemaType', 'OpenApi3'),
    textElement('schemaUploadFileExtension', 'yaml'),
    textElement('schemaUploadFileName', `${className.toLowerCase()}_openapi`),
    textElement('registrationProviderAsset', className),
    textElement('registrationProviderType', ctx.providerType)
  ]
});

const updateRegistration = (registration: Xml.Element, ctx: EsrContext, yaml: string): Xml.Element => {
  const metadata = Xml.children(registration, '*');
  const schema = metadata.find(child => child.name === 'schema');
  const firstOperation = metadata.find(child => child.name === 'operations');
  const operations = getOperationsFromYaml(ctx.oasSpec).map(
    ({ name, active }): Xml.Element => ({
      name: 'operations',
      attributes: {},
      children: ['\n    ', textElement('name', name), '\n    ', textElement('active', String(active)), '\n  ']
    })
  );
  const updated = metadata.flatMap(child => {
    if (child.name === 'operations') return child === firstOperation ? operations : [];
    if (child.name === 'schema')
      return child === schema && !ctx.isESRDecomposed ? [{ ...child, children: [yaml] }] : [];
    return [child];
  });
  return {
    ...registration,
    children: [
      ...updated,
      ...(!ctx.isESRDecomposed && !schema ? [textElement('schema', yaml)] : []),
      ...(firstOperation ? [] : operations)
    ]
  };
};

/**
 * Builds the ESR XML content.
 * @param existingContent - The existing XML content, if any.
 */
export const buildESRXml = Effect.fn('ApexOas.Esr.buildESRXml')(function* (
  ctx: EsrContext,
  existingContent: string | undefined,
  yaml?: string
) {
  const baseName = path.basename(ctx.newPath).split('.')[0];
  const className = ctx.newPath.includes('esr_files_for_merge')
    ? // The class name is the part before the second to last underscore
      baseName.split('_').slice(0, -2).join('_')
    : baseName;
  const safeOasSpec = yaml ?? serializeOasSpec(ctx.oasSpec);
  const registration =
    existingContent === undefined
      ? createRegistration(ctx, extractInfoProperties(ctx.oasSpec).description, className, safeOasSpec)
      : yield* Effect.fromResult(Xml.parse(existingContent)).pipe(
          Effect.filterOrFail(
            root => root.name === externalServiceRegistrationElementName,
            () => new OasGenerationFailed({ message: nls.localize('invalid_file_for_generating_oas_doc') })
          ),
          Effect.map(root => updateRegistration(root, ctx, safeOasSpec))
        );
  const events: Xml.Event[] = [
    { _tag: 'Declaration', version: '1.0', encoding: 'UTF-8' },
    { _tag: 'Text', text: '\n' },
    ...Xml.toEvents({
      ...registration,
      children: [...registration.children.flatMap(child => ['\n  ', child]), '\n']
    }),
    { _tag: 'Text', text: '\n' }
  ];
  const xml = yield* Stream.fromIterable(events).pipe(Stream.pipeThroughChannel(Xml.encodeString()), Stream.mkString);
  if (ctx.isESRDecomposed) yield* buildESRYaml(ctx.newPath, safeOasSpec);
  return xml;
});

/**
 * Writes the updated content to a file and opens it in the editor.
 * If the ESR is decomposed, it also opens the corresponding YAML file.
 */
const writeAndOpenEsrFile = Effect.fn('ApexOas.Esr.writeAndOpenEsrFile')(function* (
  ctx: EsrContext,
  updatedContent: string
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.v2.services.FsService.use(service => service.writeFile(ctx.newPath, updatedContent));
  yield* api.v2.services.FsService.use(service => service.showTextDocument(ctx.newPath));
  if (ctx.isESRDecomposed) {
    yield* api.v2.services.FsService.use(service => service.showTextDocument(replaceXmlToYaml(ctx.newPath)));
  }
});

/**
 * Opens a diff editor for the original and new ESR files.
 */
const displayFileDifferences = Effect.fn('ApexOas.Esr.displayFileDifferences')(function* (ctx: EsrContext) {
  if (!ctx.overwrite) {
    yield* openDiffFile(ctx.originalPath, ctx.newPath, 'Manual Diff of ESR XML Files');

    // If sfdx-project.json contains decomposeExternalServiceRegistrationBeta, also open a diff for the YAML OAS docs
    if (ctx.isESRDecomposed) {
      yield* openDiffFile(
        replaceXmlToYaml(ctx.originalPath),
        replaceXmlToYaml(ctx.newPath),
        'Manual Diff of ESR YAML Files'
      );
    }
  }
});

/**
 * Generates the External Service Registration metadata, writes the ESR XML/YAML files, opens diffs when needed,
 * and surfaces document diagnostics.
 */
export const generateEsrMD = Effect.fn('ApexOas.Esr.generateEsrMD')(function* (
  isESRDecomposed: boolean,
  processedOasResult: ProcessorInputOutput,
  fullPath: FullPath
) {
  const ctx: EsrContext = {
    isESRDecomposed,
    oasSpec: processedOasResult.openAPIDoc,
    overwrite: fullPath[0] === fullPath[1],
    originalPath: fullPath[0],
    newPath: fullPath[1],
    providerType: 'AuraEnabled'
  };

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  const exists = yield* fsService.fileOrFolderExists(ctx.newPath);
  const existingContent = exists ? yield* fsService.readFile(ctx.newPath) : undefined;
  const yaml = serializeOasSpec(ctx.oasSpec);
  const diagnostics = [...processedOasResult.errors, ...(yield* validateOasYaml(yaml))];
  //Step 1: Build the content of the ESR Xml file
  const updatedContent = yield* buildESRXml(ctx, existingContent, yaml);
  //Step 2: Write OpenAPI Document to File
  yield* writeAndOpenEsrFile(ctx, updatedContent);
  // Step 3: If the user chose to merge, open a diff between the original and new ESR files
  yield* displayFileDifferences(ctx);

  // Step: 4 Create entries in problems tab for generated file
  yield* createProblemTabEntriesForOasDocument(
    ctx.isESRDecomposed ? replaceXmlToYaml(ctx.newPath) : ctx.newPath,
    diagnostics,
    ctx.isESRDecomposed ? undefined : updatedContent
  );
  return diagnostics;
});

export const replaceXmlToYaml = (filePath: string): string =>
  filePath.replace('.externalServiceRegistration-meta.xml', '.yaml');

const openDiffFile = Effect.fn('ApexOas.Esr.openDiffFile')(function* (
  filepath1: string,
  filepath2: string,
  diffWindowName: string
) {
  yield* OasUiService.use(service => service.openDiff(URI.file(filepath1), URI.file(filepath2), diffWindowName));
});
