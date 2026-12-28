/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Schema from 'effect/Schema';
import * as path from 'node:path';
import type { URI } from 'vscode-uri';
import { OasValidationFailed } from '../errors';
import { messages } from '../messages/i18n';
import { nls } from '../messages/nls';
import { processOasDocument } from '../oas/documentProcessorPipeline/oasProcessor';
import { externalServiceRegistrationElementName, RegistrationProviderType } from '../oas/schemas';
import { createProblemTabEntriesForOasDocument, parseOASDocFromYaml } from '../oasUtils';
import { type SuccessOnlyCommandKey } from '../utils/notificationMode';

const COMMAND: SuccessOnlyCommandKey = messages.validate_oas_document;

const invalidRegistration = () =>
  new OasValidationFailed({ message: nls.localize('invalid_file_for_generating_oas_doc') });

const readTextField = (root: Xml.Element, name: string): string | undefined => {
  const [field, duplicate] = Xml.children(root, name);
  return field && !duplicate && Xml.children(field, '*').length === 0 ? Xml.text(field) : undefined;
};

const readOpenApiDocument = Effect.fn('ApexOas.OasChecker.readOpenApiDocument')(function* (fullPath: string) {
  const isEmbedded = fullPath.endsWith('.externalServiceRegistration-meta.xml');
  if (!isEmbedded && !fullPath.endsWith('.yaml')) return yield* invalidRegistration();

  const xmlFilePath = isEmbedded
    ? fullPath
    : path.join(
        path.dirname(fullPath),
        `${path.basename(fullPath).split('.')[0]}.externalServiceRegistration-meta.xml`
      );
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  const xml = yield* fsService.readFile(xmlFilePath).pipe(Effect.mapError(invalidRegistration));
  const registration = yield* Effect.fromResult(Xml.parse(xml)).pipe(
    Effect.mapError(invalidRegistration),
    Effect.filterOrFail(
      root =>
        root.name === externalServiceRegistrationElementName &&
        Schema.is(RegistrationProviderType)(readTextField(root, 'registrationProviderType')?.trim()),
      invalidRegistration
    )
  );
  if (!isEmbedded) return { yaml: yield* fsService.readFile(fullPath) };

  const schema = readTextField(registration, 'schema');
  return schema?.trim() ? { yaml: schema, embeddedXml: xml } : undefined;
});

/**
 * Validates an OpenAPI Document.
 */
export const validateOpenApiDocument = Effect.fn('ApexOas.Command.validateOpenApiDocument')(function* (
  sourceUri: URI | URI[]
) {
  if (Array.isArray(sourceUri)) {
    return yield* invalidRegistration();
  }
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const fullPath = sourceUri
    ? sourceUri.fsPath
    : yield* api.v2.services.EditorService.use(service => service.getActiveEditorUri()).pipe(
        Effect.map(uri => uri.fsPath),
        Effect.catchTag('NoActiveEditorError', () => Effect.succeed(''))
      );

  const openApiDocument = yield* readOpenApiDocument(fullPath);

  if (!openApiDocument?.yaml) {
    return yield* new OasValidationFailed({ message: nls.localize('no_oas_doc_in_file') });
  }

  // Step 3: Process the OAS document
  const processedOasResult = yield* processOasDocument(parseOASDocFromYaml(openApiDocument.yaml), {
    isRevalidation: true
  });

  // Step 4: Report/Refresh problems found
  yield* createProblemTabEntriesForOasDocument(fullPath, processedOasResult, openApiDocument.embeddedXml);

  // Step 5: Notify Success
  yield* notificationMode.showSuccessNotification(
    COMMAND,
    nls.localize('check_openapi_doc_succeeded', path.basename(fullPath))
  );
});
