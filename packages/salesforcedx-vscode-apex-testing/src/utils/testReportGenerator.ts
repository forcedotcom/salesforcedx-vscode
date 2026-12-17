/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { TestResult, OutputFormat, TestSortOrder } from '@salesforce/vscode-services/v2';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import {
  APEX_TESTING_SECTION,
  DEFAULT_TEST_PERFORMANCE_THRESHOLD_MS,
  TEST_COVERAGE_THRESHOLD_KEY,
  TEST_PERFORMANCE_THRESHOLD_KEY
} from '../constants';
import { nls } from '../messages';

export type ApexTestReport = { readonly uri: URI; readonly format: OutputFormat };

/** Generates report URI using the library's format: test-result-{testRunId}.{ext} */
const generateReportUri = (outputDir: URI, testRunId: string | undefined, format: OutputFormat): URI => {
  const extension = format === 'markdown' ? '.md' : '.txt';
  const filename = `test-result-${testRunId ?? 'default'}${extension}`;
  return Utils.joinPath(outputDir, filename);
};

export const savedReportLookup = Effect.fn('ApexTesting.savedReportLookup')(function* (
  outputDir: URI,
  filenames: ReadonlySet<string>
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const settings = yield* api.v2.services.SettingsService;
  const preferred = yield* settings.getValueOrElse<OutputFormat>(APEX_TESTING_SECTION, 'outputFormat', 'markdown');
  const formats: OutputFormat[] = [preferred, preferred === 'markdown' ? 'text' : 'markdown'];
  return (testRunId?: string) =>
    formats
      .map(format => ({ format, uri: generateReportUri(outputDir, testRunId, format) }))
      .find(({ uri }) => filenames.has(Utils.basename(uri)));
});

export const getTestThresholds = Effect.fn('ApexTesting.getTestThresholds')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const settings = yield* api.v2.services.SettingsService;
  return yield* Effect.all({
    performanceThresholdMs: settings.getValueOrElse(
      APEX_TESTING_SECTION,
      TEST_PERFORMANCE_THRESHOLD_KEY,
      DEFAULT_TEST_PERFORMANCE_THRESHOLD_MS
    ),
    coverageThresholdPercent: settings.getValueOrElse(APEX_TESTING_SECTION, TEST_COVERAGE_THRESHOLD_KEY, 75)
  });
});

/** Opens the report in the editor using the format it was saved in. */
export const openTestReport = Effect.fn('writeAndOpenTestReport.openReport')(function* (
  reportUri: URI,
  format: OutputFormat
) {
  if (format === 'markdown') {
    yield* Effect.tryPromise(() => vscode.commands.executeCommand('markdown.preview.refresh')).pipe(
      Effect.catch(() => Effect.void)
    );
    yield* Effect.tryPromise(() => vscode.commands.executeCommand('markdown.showPreview', reportUri));
  } else {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    yield* api.v2.services.FsService.use(service =>
      service.showTextDocument(reportUri, { preview: false, preserveFocus: false })
    );
  }
});

/** Writes test report to file. Callers are responsible for notifying the user and providing action button wiring. */
export const writeAndOpenTestReport = Effect.fn('writeAndOpenTestReport')(function* (
  result: TestResult,
  outputDir: URI,
  format: OutputFormat,
  codeCoverage: boolean = false,
  sortOrder: TestSortOrder = 'runtime'
) {
  yield* Effect.annotateCurrentSpan({ outputFormat: format });
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channelSvc = yield* api.v2.services.ChannelService;
  const { performanceThresholdMs, coverageThresholdPercent } = yield* getTestThresholds();
  const timestamp = yield* DateTime.nowAsDate;
  yield* api.v2.services.ApexTestService.use(service =>
    service.writeResultFiles(
      result,
      outputDir,
      { resultFormats: [format] },
      {
        format,
        sortOrder,
        performanceThresholdMs,
        coverageThresholdPercent,
        codeCoverage,
        timestamp,
        lineEnding: '\n',
        writeTestRunId: false
      }
    )
  ).pipe(Effect.tapError(error => channelSvc.appendToChannel(`Failed to write test report: ${String(error)}`)));

  // Generate filename using library's format: test-result-{testRunId}.{ext}
  const testRunId = result.summary?.testRunId;
  const reportUri = generateReportUri(outputDir, testRunId, format);

  // Always print the report location to the Apex Testing output channel so it's easy to find later.
  yield* channelSvc.appendToChannel(nls.localize('apex_test_report_written_to_message', reportUri.toString()));

  // If markdown format, add a tip about viewing the preview
  if (format === 'markdown') {
    yield* channelSvc.appendToChannel(nls.localize('apex_test_report_markdown_preview_tip'));
  }

  return reportUri;
});
