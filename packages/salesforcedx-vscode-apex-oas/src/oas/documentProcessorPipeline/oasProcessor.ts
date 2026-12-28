/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import type { OpenAPIV3 } from 'openapi-types';
import { methodValidationStep } from './methodValidationStep';
import { oasReorderStep } from './oasReorderStep';
import { propertyCorrectionStep } from './propertyCorrectionStep';
import { reconcileDuplicateSemanticPathsStep } from './reconcileDuplicateSemanticPathsStep';

type ProcessOasDocumentOptions = {
  eligibleMethodNames?: readonly string[];
};

export const processOasDocument = Effect.fn('ApexOas.Process.run')(function* (
  document: OpenAPIV3.Document,
  options?: ProcessOasDocumentOptions
) {
  return yield* Effect.succeed({
    openAPIDoc: document,
    errors: [],
    eligibleMethodNames: options?.eligibleMethodNames
  }).pipe(
    Effect.tap(() => Effect.logDebug({ event: 'pipelineInput', document })),
    Effect.flatMap(propertyCorrectionStep),
    Effect.flatMap(reconcileDuplicateSemanticPathsStep),
    Effect.flatMap(methodValidationStep),
    Effect.flatMap(oasReorderStep),
    Effect.tap(output => Effect.logDebug({ event: 'pipelineOutput', output }))
  );
});
