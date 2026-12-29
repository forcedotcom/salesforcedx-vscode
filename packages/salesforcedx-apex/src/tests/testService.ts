/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type {
  ApexTestProgressReporter,
  AsyncTestArrayConfiguration,
  AsyncTestConfiguration,
  OutputDirConfig,
  SyncTestConfiguration,
  TestResult,
  TestRunIdResult
} from './apiTypes';
import { type Connection } from '@salesforce/core';
import type { TestLevel } from '@salesforce/effect-schemas/api/metadataApi' with { 'resolution-mode': 'import' };
import { type Duration } from '@salesforce/kit';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import { CoreFileOutput } from '../effect/coreFileOutput';
import { FileOutput } from '../effect/fileOutput';
import { buildAsyncPayload, buildSyncPayload } from '../effect/testPayloads';
import { retrieveAllSuites } from '../effect/testSuites';
import { writeResultFiles as writeResultFilesEffect } from '../effect/writeResultFiles';
import { AsyncTests } from './asyncTests';
import { type CancellationToken } from './cancellation';
import { formatTestErrors } from './diagnosticUtil';
import { SyncTests } from './syncTests';

type WriteTestResultOptions = {
  detailedCoverage?: boolean;
  format?: 'markdown' | 'text';
  sortOrder?: 'runtime' | 'coverage' | 'severity';
  performanceThresholdMs?: number;
  coverageThresholdPercent?: number;
  timestamp?: Date;
  lineEnding?: '\n' | '\r\n';
  writeTestRunId?: boolean;
  includeSetup?: boolean;
};
/** Keeps typed failures as ordinary Promise rejections for existing class consumers. */
const runTestServiceOperation = async <A, E extends Error>(operation: Effect.Effect<A, E>): Promise<A> =>
  Result.getOrThrowWith(await operation.pipe(Effect.result, Effect.runPromise), formatTestErrors);

export class TestService {
  private readonly connection: Connection;
  private readonly asyncService: AsyncTests;
  private readonly syncService: SyncTests;
  private readonly fileOutput: typeof FileOutput.Service;

  constructor(connection: Connection);
  constructor(connection: Connection, fileOutput: typeof FileOutput.Service = CoreFileOutput) {
    this.connection = connection;
    this.fileOutput = fileOutput;
    this.syncService = new SyncTests(connection);
    this.asyncService = new AsyncTests(connection, fileOutput);
  }

  /**
   * Retrieve all suites in org
   * @returns list of Suites in org
   */
  public async retrieveAllSuites(): Promise<{ id: string; TestSuiteName: string }[]> {
    return runTestServiceOperation(retrieveAllSuites(this.connection).pipe(Effect.map(suites => [...suites])));
  }

  /**
   * Synchronous Test Runs
   * @param options Synchronous Test Runs configuration
   * @param codeCoverage should report code coverage
   * @param token cancellation token
   */
  public async runTestSynchronous(
    options: SyncTestConfiguration,
    codeCoverage = false,
    token?: CancellationToken
  ): Promise<TestResult | TestRunIdResult> {
    return this.syncService.runTests(options, codeCoverage, token);
  }

  /**
   * Asynchronous Test Runs
   * @param options test options
   * @param codeCoverage should report code coverage
   * @param immediatelyReturn should not wait for test run to complete, return test run id immediately
   * @param progress progress reporter
   * @param token cancellation token
   * @param timeout
   */
  public async runTestAsynchronous(
    options: AsyncTestConfiguration | AsyncTestArrayConfiguration,
    codeCoverage = false,
    immediatelyReturn = false,
    progress?: ApexTestProgressReporter,
    token?: CancellationToken,
    timeout?: Duration,
    interval?: Duration
  ): Promise<TestResult | TestRunIdResult> {
    return this.asyncService.runTests(options, codeCoverage, immediatelyReturn, progress, token, timeout, interval);
  }

  /**
   * Report Asynchronous Test Run Results
   * @param testRunId test run id
   * @param codeCoverage should report code coverages
   * @param token cancellation token
   */
  public async reportAsyncResults(
    testRunId: string,
    codeCoverage = false,
    token?: CancellationToken
  ): Promise<TestResult> {
    return this.asyncService.reportAsyncResults(testRunId, codeCoverage, token);
  }

  /**
   *
   * @param result test result
   * @param outputDirConfig config for result files
   * @param codeCoverage should report code coverage
   * @returns list of result files created
   */
  public async writeResultFiles(
    result: TestResult | TestRunIdResult,
    outputDirConfig: OutputDirConfig,
    codeCoverage = false,
    reportOptions: WriteTestResultOptions = {}
  ): Promise<string[]> {
    return runTestServiceOperation(
      writeResultFilesEffect(result, outputDirConfig, { ...reportOptions, codeCoverage }).pipe(
        Effect.provideService(FileOutput, this.fileOutput)
      )
    );
  }

  /**
   * Utility function to help build payload for https://developer.salesforce.com/docs/atlas.en-us.api_tooling.meta/api_tooling/intro_rest_resources_testing_runner_sync.htm
   */
  public async buildSyncPayload(
    testLevel: NonNullable<SyncTestConfiguration['testLevel']>,
    tests?: string,
    classnames?: string,
    /**
     * Category for this run, for Flow or Apex. Can be a single category or an array of categories.
     */
    category?: string,
    /**
     * Specifies whether to opt out of collecting code coverage information during the test run ("true") or to collect code coverage information ("false").
     * @default false
     */
    skipCodeCoverage = false,
    /** Maximum tolerated Apex test failures; 0 stops after the first failure. */
    maxFailedTests?: SyncTestConfiguration['maxFailedTests']
  ): Promise<SyncTestConfiguration> {
    return runTestServiceOperation(
      buildSyncPayload(this.connection, {
        testLevel,
        ...(isNotUndefined(tests) && { tests }),
        ...(isNotUndefined(classnames) && { classNames: classnames }),
        ...(isNotUndefined(category) && { category }),
        skipCodeCoverage,
        ...(isNotUndefined(maxFailedTests) && { maxFailedTests })
      })
    );
  }

  /**
   * Utility function to help build payload for https://developer.salesforce.com/docs/atlas.en-us.api_tooling.meta/api_tooling/intro_rest_resources_testing_runner_async.htm
   */
  public async buildAsyncPayload(
    testLevel: TestLevel,
    tests?: string,
    classNames?: string,
    suiteNames?: string,
    /**
     * Category for this run, for Flow or Apex. Can be a single category or an array of categories.
     */
    category?: string,
    /**
     * Specifies whether to opt out of collecting code coverage information during the test run ("true") or to collect code coverage information ("false").
     * @default false
     */
    skipCodeCoverage = false,
    /** Maximum tolerated Apex test failures; 0 stops after the first failure. */
    maxFailedTests?: AsyncTestConfiguration['maxFailedTests']
  ): Promise<AsyncTestConfiguration | AsyncTestArrayConfiguration> {
    return runTestServiceOperation(
      buildAsyncPayload(this.connection, {
        testLevel,
        ...(isNotUndefined(tests) && { tests }),
        ...(isNotUndefined(classNames) && { classNames }),
        ...(isNotUndefined(suiteNames) && { suiteNames }),
        ...(isNotUndefined(category) && { category }),
        skipCodeCoverage,
        ...(isNotUndefined(maxFailedTests) && { maxFailedTests })
      })
    );
  }
}
