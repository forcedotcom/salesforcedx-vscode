/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { AsyncTestOptions } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { isNotUndefined, isTruthy } from 'effect/Predicate';
import type * as vscode from 'vscode';
import { nls } from '../messages';
import { PayloadBuildError, SuiteNameUnresolvedError } from './apexTestExecutionErrors';
import { extractSuiteName, getTestName, isMethod, isSuite } from './testItemUtils';

type PayloadBuildResult = {
  payload: AsyncTestOptions;
  hasSuite: boolean;
  hasClass: boolean;
};

/**
 * Builds a test execution payload based on the tests to run.
 * Delegates namespace handling to the services API.
 * Fails with SuiteNameUnresolvedError (no resolvable suite name) or PayloadBuildError (no payload produced).
 */
export const buildTestPayload = Effect.fn('buildTestPayload')(function* (
  testsToRun: vscode.TestItem[],
  codeCoverage: boolean
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const testService = yield* api.v2.services.ApexTestService;
  const skipCodeCoverage = !codeCoverage;

  const suites = testsToRun.filter(item => isSuite(item.id));
  const allSuites = suites.length > 0 && suites.length === testsToRun.length;

  const payloadBuildError = () =>
    new PayloadBuildError({ message: nls.localize('apex_test_payload_build_failed_message') });

  // Map payload errors to the execution service's localized error.
  const build = (options: { methods?: string; className?: string; suiteName?: string }) =>
    testService
      .buildAsyncPayload({
        testLevel: 'RunSpecifiedTests',
        ...(isNotUndefined(options.methods) && { tests: options.methods }),
        ...(isNotUndefined(options.className) && { classNames: options.className }),
        ...(isNotUndefined(options.suiteName) && { suiteNames: options.suiteName }),
        skipCodeCoverage
      })
      .pipe(Effect.mapError(payloadBuildError));

  if (allSuites) {
    return yield* Effect.succeed(suites.map(item => extractSuiteName(item.id)).filter(isTruthy)).pipe(
      Effect.filterOrFail(
        suiteNames => suiteNames.length > 0,
        () =>
          new SuiteNameUnresolvedError({
            message: nls.localize('apex_test_suite_name_not_determined_message')
          })
      ),
      Effect.map(suiteNames => ({ suiteName: suiteNames.join(',') })),
      Effect.flatMap(build),
      Effect.map(payload => ({ payload, hasSuite: true, hasClass: false }) satisfies PayloadBuildResult)
    );
  }

  const methodNames = testsToRun.filter(item => isMethod(item.id)).map(item => getTestName(item));
  if (methodNames.length > 0) {
    const payload = yield* build({ methods: methodNames.join(',') });
    return { payload, hasSuite: false, hasClass: false } satisfies PayloadBuildResult;
  }

  const classNames = testsToRun.filter(item => !isSuite(item.id)).map(getTestName);
  if (classNames.length > 0) {
    const hasClass = classNames.length === 1;
    const classParam = hasClass ? classNames[0] : classNames.join(',');
    const payload = yield* build({ className: classParam });
    return { payload, hasSuite: false, hasClass } satisfies PayloadBuildResult;
  }

  return yield* new PayloadBuildError({ message: nls.localize('apex_test_payload_build_failed_message') });
});
