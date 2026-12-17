/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  ApexTestProgressReporter,
  ApexTestQueueItem,
  ApexTestQueueItemRecord,
  ApexTestResult,
  ApexTestRunResult,
  AsyncTestArrayConfiguration,
  AsyncTestConfiguration,
  TestResult,
  TestRunIdResult
} from './apiTypes';
import type { CancellationToken } from './cancellation';
import type { Connection } from '@salesforce/core';
import type { Duration } from '@salesforce/kit';
import { isUnknownError } from 'effect/Cause';
import * as EffectDuration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as AsyncTestReporting from '../effect/asyncTestReporting';
import * as AsyncTestResults from '../effect/asyncTestResults';
import { CoreFileOutput } from '../effect/coreFileOutput';
import { FileOutput } from '../effect/fileOutput';
import { ApexTestRunCancelledError } from '../effect/schema/errors';
import { formatTestErrors } from './diagnosticUtil';

const runOperation = async <A, E extends Error>(effect: Effect.Effect<A, E>): Promise<A> =>
  Result.getOrThrowWith(await effect.pipe(Effect.result, Effect.runPromise), error =>
    isUnknownError(error) ? error.cause : error
  );

/** Writes the raw asynchronous test result using the caller's filesystem implementation. */
export const writeAsyncResultsToFile = (
  formattedResults: TestResult,
  runId: string,
  fileOutput: typeof FileOutput.Service = CoreFileOutput
): Promise<void> =>
  runOperation(
    AsyncTestReporting.writeAsyncResultsToFile(formattedResults, runId).pipe(
      Effect.asVoid,
      Effect.provideService(FileOutput, fileOutput)
    )
  );

type AsyncTestRun = { runId: string; queueItem: ApexTestQueueItem };

/** Promise compatibility adapter for asynchronous Apex and Flow tests. */
export class AsyncTests {
  constructor(
    public readonly connection: Connection,
    private readonly fileOutput: typeof FileOutput.Service = CoreFileOutput
  ) {}

  /** Submits a test run and optionally waits for its results. A polling timeout returns the run ID. */
  public runTests(
    options: AsyncTestConfiguration | AsyncTestArrayConfiguration,
    codeCoverage = false,
    exitOnTestRunId = false,
    progress?: ApexTestProgressReporter,
    token?: CancellationToken,
    timeout?: Duration,
    interval?: Duration
  ): Promise<TestResult | TestRunIdResult> {
    return this.runReport(
      AsyncTestReporting.runTests(this.connection, options, {
        codeCoverage,
        exitOnTestRunId,
        progress,
        token,
        timeout: timeout && EffectDuration.millis(timeout.milliseconds),
        interval: interval && EffectDuration.millis(interval.milliseconds)
      })
    );
  }

  public reportAsyncResults(testRunId: string, codeCoverage = false, token?: CancellationToken): Promise<TestResult> {
    return this.runReport(AsyncTestReporting.reportAsyncResults(this.connection, testRunId, codeCoverage, token));
  }

  public checkRunStatus(
    testRunId: string,
    progress?: ApexTestProgressReporter
  ): Promise<{
    testsComplete: boolean;
    testRunSummary: ApexTestRunResult;
  }> {
    return runOperation(
      AsyncTestReporting.checkRunStatus(this.connection, testRunId, progress).pipe(
        Effect.map(({ testsComplete, testRunSummary }) => ({
          testsComplete,
          // The published type declares fields as present even when Tooling omits them or returns null.
          testRunSummary: testRunSummary as ApexTestRunResult
        }))
      )
    );
  }

  public formatAsyncResults(
    asyncRunResult: AsyncTestRun,
    commandStartTime: number,
    codeCoverage = false,
    testRunSummary: ApexTestRunResult,
    progress?: ApexTestProgressReporter
  ): Promise<TestResult> {
    return runOperation(
      AsyncTestReporting.formatReportedResults(
        this.connection,
        asyncRunResult,
        commandStartTime,
        codeCoverage,
        testRunSummary,
        progress
      )
    );
  }

  public getAsyncTestResults(queueItem: ApexTestQueueItem): Promise<ApexTestResult[]> {
    return runOperation(AsyncTestReporting.getAsyncTestResults(this.connection, queueItem));
  }

  public abortTestRun(testRunId: string, progress?: ApexTestProgressReporter): Promise<void> {
    return runOperation(
      AsyncTestReporting.abortRunWithProgress(this.connection, testRunId, progress).pipe(Effect.asVoid)
    );
  }

  public supportsTestSetupFeature(): Promise<boolean> {
    return runOperation(AsyncTestReporting.supportsTestSetupFeature(this.connection));
  }

  public isJobIdForFlowTestRun(testRunId: string): Promise<boolean> {
    return runOperation(AsyncTestReporting.isJobIdForFlowTestRun(this.connection, testRunId));
  }

  public defineApiVersion(): Promise<Connection> {
    return runOperation(AsyncTestReporting.defineApiVersion(this.connection));
  }

  public cloneConnectionWithNewVersion(newVersion: string): Promise<Connection> {
    return runOperation(AsyncTestReporting.cloneConnectionWithNewVersion(this.connection, newVersion));
  }

  public mapTestResultsByCategory(records: ApexTestQueueItemRecord[]): {
    apexTestIds: string[];
    flowTestIds: string[];
  } {
    return AsyncTestResults.mapTestResultsByCategory(records);
  }

  public getFlowTestResults(recordIds: string[]): Promise<ApexTestResult[]> {
    return runOperation(AsyncTestReporting.getFlowTestResults(this.connection, recordIds));
  }

  public getApexTestResults(recordIds: string[], isTestSetup: boolean): Promise<ApexTestResult[]> {
    return runOperation(AsyncTestReporting.getApexTestResults(this.connection, recordIds, isTestSetup));
  }

  public buildChunkedQueries(queryTemplate: string, recordIds: string[]): string[] {
    return AsyncTestResults.buildChunkedQueries(queryTemplate, recordIds);
  }

  private async runReport<A, E extends Error>(effect: Effect.Effect<A, E, FileOutput>): Promise<A> {
    try {
      return await runOperation(effect.pipe(Effect.provideService(FileOutput, this.fileOutput)));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw formatTestErrors(Schema.is(ApexTestRunCancelledError)(error) ? new Error(error.message) : error);
    }
  }
}
