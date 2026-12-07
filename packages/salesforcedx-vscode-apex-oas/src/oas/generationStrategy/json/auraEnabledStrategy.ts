/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { OasClassContext } from '../../apexSourceMetadata';
import { ExtensionProviderService, annotateRootSpan } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { OasGenerationFailed } from '../../../errors';

export const generateAuraEnabledOas = Effect.fn('ApexOas.AuraEnabled.generateOAS')(function* (
  classContext: OasClassContext
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const connection = yield* api.v2.services.ConnectionService.use(service => service.getConnection());
  const result = yield* Effect.tryPromise({
    try: () => connection.request({ method: 'GET', url: `/specifications/oas3/apex/${classContext.name}` }),
    catch: cause => new OasGenerationFailed({ message: `Failed to fetch OAS specification from org: ${String(cause)}` })
  });
  yield* annotateRootSpan({ strategyName: 'AuraEnabled', biddedCallCount: 0, llmCallCount: 0, generationSize: 0 });
  return JSON.stringify(result);
});
