/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type * as DeclarationviewsapexTestTreeService from '../views/apexTestTreeService';
import type * as Declarationsalesforceapexnodeeffect from '@salesforce/apex-node/effect';
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';

import type { BuildAsyncPayloadOptions, AsyncTestOptions, TestResult } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { isError, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Str from 'effect/String';
import { type Progress, TestRunRequest } from 'vscode';
import { type URI } from 'vscode-uri';
import { APEX_TESTING_SECTION } from '../constants';
import { nls } from '../messages';
import { writeAndOpenTestReport } from '../utils/testReportGenerator';
import { writeTestResultJsonFile } from '../utils/testUtils';
import { ApexTestExecutionService } from '../views/apexTestExecutionService';
import { getTestController } from '../views/testController';

type ApexTestRunOptions = {
  payload: AsyncTestOptions;
  outputDir: URI;
  codeCoverage: boolean;
  concise: boolean;
  telemetryTrigger: 'quickPick' | 'codeAction' | 'testView';
  progress?: Progress<{ increment?: number; message?: string }>;
};

/**
 * Shared run-command context: the prompt/channel services plus the `Ended …` completion sentinel that
 * the quick-pick + code-action commands both set up identically before running.
 */
export const getRunCommandContext = Effect.fn('getRunCommandContext')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const channelService = yield* api.v2.services.ChannelService;
  const executionName = nls.localize('apex_test_run_text');
  // e2e specs gate completion on the `Ended SFDX: …` channel sentinel
  const appendEnded = channelService.appendToChannel(`Ended ${executionName}`);
  return { promptService, channelService, executionName, appendEnded };
});

/**
 * Shared prelude for the quick-pick + code-action run commands: read the codeCoverage/concise settings,
 * then resolve the payload through ApexTestService and outputDir
 * concurrently. `buildPayload`/`outputDir` are the only bits that differ between the two callers.
 */
export const resolveRunInputs = <E, R>(
  buildPayload: (codeCoverage: boolean) => BuildAsyncPayloadOptions,
  outputDir: Effect.Effect<URI, E, R>
) =>
  Effect.gen(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const settings = yield* api.v2.services.SettingsService;
    const codeCoverage = yield* settings.getValueOrElse(APEX_TESTING_SECTION, 'retrieve-test-code-coverage', false);
    const concise = yield* settings.getValueOrElse(APEX_TESTING_SECTION, 'test-run-concise', false);
    const resolved = yield* Effect.all(
      {
        payload: api.v2.services.ApexTestService.use(service => service.buildAsyncPayload(buildPayload(codeCoverage))),
        outputDir
      },
      { concurrency: 'unbounded' }
    );
    return { codeCoverage, concise, payload: resolved.payload, outputDir: resolved.outputDir };
  });

/** Append human-formatted test output to the output channel */
const appendTestOutput = Effect.fn('runApexTests.appendTestOutput')(function* (
  result: TestResult,
  codeCoverage: boolean,
  concise: boolean
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const svc = yield* api.v2.services.ChannelService;
  yield* api.v2.services.ApexTestService.use(service =>
    service.formatHumanReport(result, {
      detailedCoverage: codeCoverage,
      concise
    })
  ).pipe(
    Effect.map(Str.split(/\r?\n/)),
    Effect.map(Stream.fromIterable),
    Stream.unwrap,
    Stream.tap(line => Effect.log(line)),
    Stream.tap(line => svc.appendToChannel(line)),
    Stream.runDrain
  );
});

/** Span `status.message` is this `message` (cause chain). Nested `.cause` is stack only; keep the rejection there so the channel shows the innermost message. @ExportTaggedError */
export class ApexTestRunError extends Schema.TaggedError<ApexTestRunError>()('ApexTestRunError', {
  message: Schema.String,
  cause: Schema.Unknown
}) {}

const rejectionMessages = (error: unknown): readonly string[] =>
  isError(error)
    ? [
        getMessageFromError(error),
        ...(isError(error.cause) ? rejectionMessages(error.cause) : []),
        ...(error instanceof AggregateError ? error.errors.flatMap((nested: unknown) => rejectionMessages(nested)) : [])
      ]
    : [getMessageFromError(error)];

/** Runs Apex tests and writes results. Returns the completed (or soft-failed) test result plus the
 * generated report's location/format for callers to wire into a success toast's "Open Report" action.
 * `result` is undefined when the stream produced no terminal result; `reportUri` is
 * undefined when report generation failed (channel gets a warning line, but the run itself still
 * succeeds — no toast interruption). */
export const runApexTests: (options: ApexTestRunOptions) => Effect.Effect<
  | {
      result: undefined;
      reportUri: undefined;
      outputFormat: 'markdown';
    }
  | {
      result: {
        readonly summary: {
          readonly failRate: string;
          readonly testsRan: number;
          readonly orgId: string;
          readonly outcome: 'Aborted' | 'Completed' | 'Failed' | 'Passed' | 'Processing' | 'Queued' | 'Skipped';
          readonly passing: number;
          readonly failing: number;
          readonly skipped: number;
          readonly passRate: string;
          readonly skipRate: string;
          readonly testStartTime: string;
          readonly testExecutionTimeInMs: number;
          readonly testTotalTimeInMs: number;
          readonly testSetupTimeInMs?: number | undefined;
          readonly commandTimeInMs: number;
          readonly hostname: string;
          readonly username?: string | undefined;
          readonly testRunId?: string | undefined;
          readonly userId?: string | undefined;
          readonly testRunCoverage?: string | undefined;
          readonly orgWideCoverage?: string | undefined;
          readonly totalLines?: number | undefined;
          readonly coveredLines?: number | undefined;
        };
        readonly tests: {
          readonly id?: string | undefined;
          readonly queueItemId?: string | undefined;
          readonly stackTrace?: string | null | undefined;
          readonly message?: string | null | undefined;
          readonly asyncApexJobId?: string | undefined;
          readonly methodName?: string | undefined;
          readonly outcome: 'CompileFail' | 'Fail' | 'Pass' | 'Skip';
          readonly apexLogId?: string | null | undefined;
          readonly apexClass: {
            readonly id?: string | undefined;
            readonly name: string;
            readonly namespacePrefix?: string | null | undefined;
            readonly fullName: string;
          };
          readonly runTime: number;
          readonly testTimestamp?: string | undefined;
          readonly fullName: string;
          readonly perClassCoverage?:
            | {
                readonly apexClassOrTriggerName: string;
                readonly apexClassOrTriggerId: string;
                readonly apexTestClassId: string;
                readonly apexTestMethodName: string;
                readonly numLinesCovered: number;
                readonly numLinesUncovered: number;
                readonly percentage: string;
                readonly coverage?:
                  | {
                      readonly coveredLines: number[];
                      readonly uncoveredLines: number[];
                    }
                  | undefined;
              }[]
            | undefined;
          readonly diagnostic?:
            | {
                readonly lineNumber?: number | undefined;
                readonly columnNumber?: number | undefined;
                readonly exceptionMessage?: string | undefined;
                readonly compileProblem?: string | undefined;
                readonly exceptionStackTrace?: string | undefined;
                readonly className?: string | undefined;
              }
            | undefined;
          readonly category?: 'Apex' | 'Flow' | undefined;
        }[];
        readonly setup?:
          | {
              readonly id?: string | undefined;
              readonly stackTrace?: string | undefined;
              readonly message?: string | undefined;
              readonly asyncApexJobId?: string | undefined;
              readonly methodName: string;
              readonly apexLogId?: string | undefined;
              readonly apexClass: {
                readonly id?: string | undefined;
                readonly name: string;
                readonly namespacePrefix?: string | undefined;
                readonly fullName: string;
              };
              readonly testSetupTime: number;
              readonly testTimestamp?: string | undefined;
              readonly fullName: string;
              readonly diagnostic?:
                | {
                    readonly lineNumber?: number | undefined;
                    readonly columnNumber?: number | undefined;
                    readonly exceptionMessage?: string | undefined;
                    readonly compileProblem?: string | undefined;
                    readonly exceptionStackTrace?: string | undefined;
                    readonly className?: string | undefined;
                  }
                | undefined;
            }[]
          | undefined;
        readonly codecoverage?:
          | {
              readonly apexId: string;
              readonly name: string;
              readonly type: 'ApexClass' | 'ApexTrigger';
              readonly numLinesCovered: number;
              readonly numLinesUncovered: number;
              readonly percentage: string;
              readonly coveredLines: number[];
              readonly uncoveredLines: number[];
            }[]
          | undefined;
      };
      reportUri: URI | undefined;
      outputFormat: 'markdown' | 'text';
    },
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | Declarationsalesforcevscodeservicesv2.SettingsError
  | Declarationsalesforceapexnodeeffect.ApexReportError
  | ApexTestRunError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.SettingsService
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | DeclarationviewsapexTestTreeService.ApexTestTreeService
  | ApexTestExecutionService
> = Effect.fn('runApexTests')(function* (options: ApexTestRunOptions) {
  yield* Effect.annotateCurrentSpan('trigger', options.telemetryTrigger);

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  // The scoped apex-node run aborts server-side when the progress fiber is interrupted.
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Effect.acquireRelease(
        Effect.sync(() => getTestController().getController().createTestRun(new TestRunRequest())),
        testRun => Effect.sync(() => testRun.end())
      );
      return yield* ApexTestExecutionService.use(service => service.streamTestRun({ ...options, run, testsToRun: [] }));
    })
  ).pipe(
    Effect.mapError(error => new ApexTestRunError({ message: rejectionMessages(error).join(': '), cause: error }))
  );

  // Only a terminal event supplies the authoritative result.
  if (isUndefined(result)) {
    return { result: undefined, reportUri: undefined, outputFormat: 'markdown' as const };
  }

  // This stream already populated Test Explorer; its result-file watcher must not create another run.
  yield* ApexTestExecutionService.use(service => service.claimResultFile(result, options.outputDir));

  // Non-fatal: a write failure logs and the run continues (report generation still happens below).
  yield* writeTestResultJsonFile(result, options.outputDir, options.codeCoverage).pipe(
    Effect.catch(error => Effect.logError(`Failed to write JSON test result file: ${String(error)}`))
  );

  yield* appendTestOutput(result, options.codeCoverage, options.concise);

  // Generate and open test report
  const settings = yield* api.v2.services.SettingsService;
  const outputFormat = yield* settings.getValueOrElse<'markdown' | 'text'>(
    APEX_TESTING_SECTION,
    'outputFormat',
    'markdown'
  );
  const sortOrder = yield* settings.getValueOrElse<'runtime' | 'coverage' | 'severity'>(
    APEX_TESTING_SECTION,
    'testSortOrder',
    'runtime'
  );
  const channelService = yield* api.v2.services.ChannelService;
  const reportUri = yield* writeAndOpenTestReport(
    result,
    options.outputDir,
    outputFormat,
    options.codeCoverage,
    sortOrder
  ).pipe(
    Effect.catch(error =>
      Effect.logError(`Failed to generate test report: ${String(error)}`).pipe(
        Effect.andThen(
          channelService.appendToChannel(nls.localize('apex_test_report_generation_failed_message', String(error)))
        ),
        Effect.as(undefined)
      )
    )
  );

  const summary = result.summary;
  // annotate the enclosing `runApexTests` span; duration captured automatically
  yield* Effect.annotateCurrentSpan({
    trigger: options.telemetryTrigger,
    testsRan: Number(summary?.testsRan ?? 0),
    testsPassed: Number(summary?.passing ?? 0),
    testsFailed: Number(summary?.failing ?? 0)
  });

  return { result, reportUri, outputFormat };
});
