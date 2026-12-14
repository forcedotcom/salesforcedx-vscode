/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Stream from 'effect/Stream';
import { FileType } from 'vscode';
import { Utils } from 'vscode-uri';
import { getTestResultsFolder } from '../utils/pathHelpers';
import { sortByMtimeAscending } from '../utils/sortHelpers';
import { type ApexTestReport, findSavedTestReport } from '../utils/testReportGenerator';

const historyLimit = 10;
const resultFilename = /^test-result-[a-z\d]+\.json$/i;

export type ApexTestRun = {
  readonly result: TestResult;
  readonly report?: ApexTestReport;
  readonly savedAt?: number;
};

export const testRunKey = ({ result: { summary } }: ApexTestRun) =>
  summary.testRunId ?? `default-${summary.testStartTime}`;

export const testRunTimestamp = ({ result: { summary }, savedAt }: ApexTestRun) => {
  const start = Date.parse(summary.testStartTime);
  return Number.isFinite(start) ? start : savedAt;
};

export const readRecentTestRuns = Effect.fn('ApexTesting.readRecentTestRuns')(
  function* (orgId: string, latest?: ApexTestRun) {
    const directory = yield* getTestResultsFolder();
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const fs = yield* api.v2.services.FsService;
    const apex = yield* api.v2.services.ApexTestService;
    const files = yield* fs.readDirectoryWithTypes(directory);
    const candidates = files.filter(
      ({ uri, type }) => type === FileType.File && resultFilename.test(Utils.basename(uri))
    );
    const stats = yield* Effect.forEach(
      candidates,
      ({ uri }) =>
        fs.stat(uri).pipe(
          Effect.map(({ mtime }) => ({ uri, mtime })),
          Effect.option
        ),
      { concurrency: 8 }
    );
    const newestFiles = sortByMtimeAscending(stats.flatMap(Option.toArray)).toReversed();
    const savedRuns = yield* Stream.fromIterable(newestFiles).pipe(
      Stream.rechunk(1),
      Stream.filterMapEffect(({ uri, mtime }) =>
        apex.readTestResult(uri).pipe(
          Effect.map(result =>
            result.summary.orgId.slice(0, 15) === orgId &&
            Utils.basename(uri) === `test-result-${result.summary.testRunId ?? 'default'}.json`
              ? Result.succeed({ result, savedAt: mtime })
              : Result.failVoid
          ),
          Effect.catch(() => Effect.succeed(Result.failVoid))
        )
      ),
      Stream.take(historyLimit),
      Stream.runCollect
    );
    const latestKey = latest && testRunKey(latest);
    const otherRuns = savedRuns.filter(run => testRunKey(run) !== latestKey);
    const latestOnDisk = savedRuns.find(run => testRunKey(run) === latestKey);
    const runs = latest ? [...otherRuns, { ...latestOnDisk, ...latest }] : otherRuns;
    return yield* Effect.forEach(
      runs.toSorted((a, b) => (testRunTimestamp(b) ?? 0) - (testRunTimestamp(a) ?? 0)).slice(0, historyLimit),
      Effect.fnUntraced(function* (run: ApexTestRun) {
        if (run.report) return run;
        const report = yield* findSavedTestReport(directory, run.result.summary.testRunId).pipe(
          Effect.catch(error => Effect.logWarning('Unable to locate the saved Apex test report', error))
        );
        return { ...run, report: report ?? undefined };
      }),
      { concurrency: 4 }
    );
  },
  (effect, _orgId, latest) =>
    effect.pipe(
      Effect.catch(error =>
        Effect.logDebug('Unable to read the Apex test run history', error).pipe(Effect.as(latest ? [latest] : []))
      )
    )
);
