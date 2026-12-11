/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceapexnodeeffect from '@salesforce/apex-node/effect';
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import type * as DeclarationeffectSchema from 'effect/Schema';
import { type URI, Utils } from 'vscode-uri';

/** Reads test-run-id.txt using FsService (works in both desktop and web) */
export const readTestRunIdFile = Effect.fn('testUtils.readTestRunIdFile')(
  function* (apexTestDir: URI) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const fileUri = Utils.joinPath(apexTestDir, 'test-run-id.txt');
    const content = yield* api.v2.services.FsService.use(service => service.readFile(fileUri));
    return content.trim();
  },
  Effect.orElseSucceed(() => undefined)
);

/** Writes result JSON, run ID, and optional coverage through apex-node's shared writer. */
export const writeTestResultJsonFile: (
  result: TestResult,
  outputDir: URI,
  codeCoverage: boolean
) => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.FsServiceError
  | Declarationsalesforceapexnodeeffect.ApexReportError
  | Declarationsalesforceapexnodeeffect.FileOutputError
  | Declarationsalesforceapexnodeeffect.PartialResultFilesError,
  ExtensionProviderService | Declarationsalesforcevscodeservicesv2.ApexTestService
> = Effect.fn('testUtils.writeTestResultJsonFile')(function* (
  result: TestResult,
  outputDir: URI,
  codeCoverage: boolean
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* (yield* api.v2.services.ApexTestService).writeResultFiles(
    result,
    outputDir,
    { resultFormats: ['json'] },
    { codeCoverage, includeSetup: true }
  );
});
