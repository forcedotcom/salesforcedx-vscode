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
import { type ApexTestReport, savedReportLookup } from '../utils/testReportGenerator';

const historyLimit = 10;
const resultFilename = /^test-result-[a-z\d]+\.json$/i;

export type ApexTestRun = {
  readonly result: TestResult;
  readonly report?: ApexTestReport;
  readonly savedAt?: number;
  readonly executionId?: string;
};

export const testRunKey = ({ result: { summary } }: ApexTestRun) =>
  summary.testRunId ?? `default-${summary.testStartTime}`;

export const testRunTimestamp = ({ result: { summary }, savedAt }: ApexTestRun) => {
  const start = Date.parse(summary.testStartTime);
  return Number.isFinite(start) ? start : savedAt;
};

export const mergeRecentRuns = (saved: readonly ApexTestRun[], published: readonly ApexTestRun[]) => {
  const runs = new Map(saved.map(run => [testRunKey(run), run]));
  published.forEach(run => {
    const key = testRunKey(run);
    const previous = runs.get(key);
    runs.set(key, {
      ...previous,
      ...run,
      report: run.report ?? previous?.report,
      executionId: run.executionId ?? previous?.executionId
    });
  });
  return Array.from(runs.values())
    .toSorted((a, b) => (testRunTimestamp(b) ?? 0) - (testRunTimestamp(a) ?? 0))
    .slice(0, historyLimit);
};

export const readRecentTestRuns = Effect.fn('ApexTesting.readRecentTestRuns')(
  function* (orgId: string, latest?: ApexTestRun) {
    const directory = yield* getTestResultsFolder();
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const fs = yield* api.v2.services.FsService;
    const apex = yield* api.v2.services.ApexTestService;
    const files = (yield* fs.readDirectoryWithTypes(directory)).filter(file => file.type === FileType.File);
    const filenames = new Set(files.map(file => Utils.basename(file.uri)));
    const candidates = files.filter(({ uri }) => resultFilename.test(Utils.basename(uri)));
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
          Effect.orElseSucceed(() => Result.failVoid)
        )
      ),
      Stream.take(historyLimit),
      Stream.runCollect
    );
    const latestKey = latest && testRunKey(latest);
    const otherRuns = savedRuns.filter(run => testRunKey(run) !== latestKey);
    const latestOnDisk = savedRuns.find(run => testRunKey(run) === latestKey);
    const runs = latest ? [...otherRuns, { ...latestOnDisk, ...latest }] : otherRuns;
    const findReport = yield* savedReportLookup(directory, filenames).pipe(
      Effect.catch(error =>
        Effect.logWarning('Unable to locate saved Apex reports', error).pipe(Effect.as(() => undefined))
      )
    );
    return runs
      .toSorted((a, b) => (testRunTimestamp(b) ?? 0) - (testRunTimestamp(a) ?? 0))
      .slice(0, historyLimit)
      .map((run: ApexTestRun) => ({ ...run, report: run.report ?? findReport(run.result.summary.testRunId) }));
  },
  (effect, _orgId, latest) =>
    effect.pipe(
      Effect.catch(error =>
        Effect.logDebug('Unable to read the Apex test run history', error).pipe(Effect.as(latest ? [latest] : []))
      )
    )
);
