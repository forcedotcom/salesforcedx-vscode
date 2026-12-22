/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, annotateRootSpan } from '@salesforce/effect-ext-utils';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import * as path from 'node:path';
import type { URI } from 'vscode-uri';
import { messages } from '../messages/i18n';
import { nls } from '../messages/nls';
import { processOasDocument } from '../oas/documentProcessorPipeline/oasProcessor';
import { generateEsrMD, pathExists } from '../oas/externalServiceRegistrationManager';
import { generateAuraEnabledOas } from '../oas/generationStrategy/json/auraEnabledStrategy';
import { checkIfESRIsDecomposed, parseOASDocFromJson, summarizeDiagnostics } from '../oasUtils';
import { OasUiService } from '../services/oasUiService';
import { type ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import { ClassNotEligible, analyzeMetadata } from './metadataOrchestrator';

const COMMAND: ProgressAndSuccessCommandKey = messages.create_openapi_doc_class;

/** @ExportTaggedError */
export class MixedFrameworksNotAllowed extends Data.TaggedError('MixedFrameworksNotAllowed')<{
  readonly message: string;
}> {}

/** REST annotation-based OAS generation has been retired. @ExportTaggedError */
export class RestOASGenerationRetired extends Data.TaggedError('RestOASGenerationRetired')<{
  readonly message: string;
}> {}

/** Whether REST (@RestResource) OpenAPI generation is enabled. Off by default — it depends on an external
 * AI model service that has proven unreliable; AuraEnabled generation is unaffected. */
/**
 * Creates an OpenAPI Document.
 */
export const createApexAction = Effect.fn('ApexOas.Command.createApexAction')(function* (sourceUri: URI | URI[]) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;

  const analysis = yield* analyzeMetadata(sourceUri);
  const className = path.basename(analysis.source.resourceUri.fsPath, '.cls');

  // Step 2.5: Check for mixed frameworks (Apex Rest + AuraEnabled)
  if (analysis.qualification.framework === 'mixed') {
    return yield* new MixedFrameworksNotAllowed({ message: nls.localize('mixed_frameworks_not_allowed', className) });
  }

  if (analysis.qualification.framework === 'restUnsupported')
    return yield* new RestOASGenerationRetired({ message: nls.localize('rest_oas_gen_retired') });
  if (analysis.qualification.framework === 'invalid')
    return yield* new ClassNotEligible({ message: nls.localize('apex_class_not_valid', className) });
  const qualification = analysis.qualification;

  // Step 5: Determine filename
  const name = className;
  const openApiFileName = `${name}.externalServiceRegistration-meta.xml`;

  // Step 6: Check if the file already exists
  const fullPath = yield* pathExists(openApiFileName);

  // Steps 7-9 run inside a progress notification so the user sees activity between accepting the folder and the final toast.
  const progressLocation = yield* api.v2.services.NotificationModeService.use(service =>
    service.getProgressLocation(COMMAND)
  );
  const oasUi = yield* OasUiService;
  const processedOasResult = yield* oasUi.withSteppedProgress(
    nls.localize('generating_oas_progress_title', name),
    progressLocation
  )(report =>
    Effect.gen(function* () {
      // Step 7: AuraEnabled is the sole supported OAS generation framework.
      yield* report(nls.localize('generating_oas_progress_generating'));
      const openApiDocument = yield* generateAuraEnabledOas(analysis.source.classContext);

      // Step 8: Process the OAS document
      yield* report(nls.localize('generating_oas_progress_processing'));
      const result = yield* processOasDocument(parseOASDocFromJson(openApiDocument), {
        eligibleMethodNames: qualification.methods.map(method => method.name),
        isRevalidation: false
      });

      // Step 9: Write OpenAPI Document to File
      yield* report(nls.localize('generating_oas_progress_writing'));
      yield* checkIfESRIsDecomposed().pipe(
        Effect.flatMap(isDecomposed => generateEsrMD(isDecomposed, result, fullPath))
      );
      return result;
    })
  );

  // Step 11: Gather metrics
  const overwrite = fullPath[0] === fullPath[1];
  const [errors, warnings, infos, hints, total] = summarizeDiagnostics(processedOasResult.errors);

  yield* annotateRootSpan({
    overwrite,
    documentTtlProblems: total,
    documentErrors: errors,
    documentWarnings: warnings,
    documentInfo: infos,
    documentHints: hints,
    command: 'SFDX: Create OpenAPI Document from This Class'
  });

  // Step 12: Notify Success — overwrite means user replaced the original ESR; otherwise a merge file was emitted alongside
  const message = overwrite
    ? nls.localize('openapi_doc_created', 'class', name)
    : nls.localize(
        'openapi_doc_created_merge',
        'class',
        path.basename(fullPath[1], '.externalServiceRegistration-meta.xml'),
        name
      );
  yield* notificationMode.showSuccessNotification(COMMAND, message);
});
