/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type Connection } from '@salesforce/core';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import { addFlowCoverage } from '../effect/flowCoverage';
import { formatSyncResults, requestSyncTests } from '../effect/syncTests';
import { nls } from '../i18n';
import { getCurrentTime } from '../utils/dateUtil';
import { type SyncTestConfiguration, type TestResult } from './apiTypes';
import { type CancellationToken } from './cancellation';
import { CodeCoverage } from './codeCoverage';
import { formatTestErrors } from './diagnosticUtil';
import { calculateCodeCoverage } from './utils';

export class SyncTests {
  public readonly connection: Connection;
  private readonly codecoverage: CodeCoverage;

  constructor(connection: Connection) {
    this.connection = connection;
    this.codecoverage = new CodeCoverage(this.connection);
  }

  /**
   * Synchronous Test Runs
   * @param options Synchronous Test Runs configuration
   * @param codeCoverage should report code coverage
   * @param token cancellation token
   */
  public async runTests(
    options: SyncTestConfiguration,
    codeCoverage = false,
    token?: CancellationToken
  ): Promise<TestResult> {
    try {
      const requestStartTime = getCurrentTime();
      const execution = await requestSyncTests(this.connection, options).pipe(Effect.result, Effect.runPromise);
      // Keep Promise rejections free of the Effect runtime's FiberFailure prefix.
      if (Result.isFailure(execution)) throw new Error(execution.failure.message);

      if (token?.isCancellationRequested) {
        throw new Error(nls.localize('testRunCancelled'));
      }

      return await this.formatSyncResults(execution.success, getCurrentTime(), codeCoverage, requestStartTime);
    } catch (e) {
      throw formatTestErrors(e);
    }
  }

  public async formatSyncResults(
    apiTestResult: unknown,
    startTime: number,
    codeCoverage = false,
    requestStartTime?: number
  ): Promise<TestResult> {
    const formatted = await formatSyncResults(this.connection, apiTestResult, startTime).pipe(
      Effect.result,
      Effect.runPromise
    );
    if (Result.isFailure(formatted)) throw new Error(formatted.failure.message);
    const result = await this.addCodeCoverage(formatted.success, codeCoverage);
    return codeCoverage
      ? await Effect.runPromise(addFlowCoverage(this.connection, result, { startTime: requestStartTime }))
      : result;
  }

  // Coverage retrieval retains its existing class implementation until its own migration.
  private async addCodeCoverage(result: TestResult, codeCoverage: boolean): Promise<TestResult> {
    await calculateCodeCoverage(
      this.codecoverage,
      codeCoverage,
      new Set(result.tests.map(test => test.apexClass.id).filter(isNotUndefined)),
      result,
      false
    );
    return result;
  }
}
