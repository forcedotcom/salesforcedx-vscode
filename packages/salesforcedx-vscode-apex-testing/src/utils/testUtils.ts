/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as PubSub from 'effect/PubSub';
import { type URI, Utils } from 'vscode-uri';
import { CodeCoverageService } from '../codecoverage/codeCoverageService';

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
export const writeTestResultJsonFile = Effect.fn('testUtils.writeTestResultJsonFile')(function* (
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
  if (codeCoverage) {
    yield* CodeCoverageService.use(service => PubSub.publish(service.resultsWritten, undefined));
  }
});
