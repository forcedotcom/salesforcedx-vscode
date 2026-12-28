/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ReportLineEnding } from '../reporters/lineEnding.js';
import type { MarkdownTextReporterOptions } from '../reporters/markdownTextReporter.js';
import type { TestResult } from '../tests/apiTypes.js';
import * as Cause from 'effect/Cause';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { formatJUnitChunks } from '../reporters/formatJUnit.js';
import { formatMarkdownTextChunks } from '../reporters/formatMarkdownText.js';
import { formatTapChunks } from '../reporters/formatTap.js';
import { formatHuman, type HumanFormatOptions } from '../reporters/humanFormatting.js';
import { ApexReportError, causeMessage } from './errors.js';

export type HumanReporterOptions = Omit<HumanFormatOptions, 'testResult' | 'detailedCoverage'> & {
  detailedCoverage?: boolean;
  lineEnding?: ReportLineEnding;
};

const formatReport = (format: string, render: () => string) =>
  Effect.try({
    try: render,
    catch: cause => new ApexReportError({ format, message: causeMessage(cause), cause: causeMessage(cause) })
  });

const collectReportChunks = (format: string, chunks: Stream.Stream<string>) =>
  Stream.runCollect(chunks).pipe(
    Effect.map(values => values.join('')),
    Effect.catchCause(cause =>
      Effect.fail(
        new ApexReportError({
          format,
          message: cause.pipe(Cause.squash, causeMessage),
          cause: cause.pipe(Cause.squash, causeMessage)
        })
      )
    )
  );

const formatStream = (format: 'tap' | 'junit', createChunks: () => Stream.Stream<string>) =>
  Effect.try({
    try: createChunks,
    catch: cause => new ApexReportError({ format, message: causeMessage(cause), cause: causeMessage(cause) })
  }).pipe(Effect.flatMap(chunks => collectReportChunks(format, chunks)));

/** Formats a human-readable test report without owning a file or output stream. */
export const formatHumanReport = Effect.fn('Apex.formatHumanReport')(
  (testResult: TestResult, options: HumanReporterOptions = {}) =>
    formatReport('human', () => {
      const report = formatHuman({
        testResult,
        detailedCoverage: options.detailedCoverage ?? false,
        concise: options.concise,
        showCategory: options.showCategory,
        color: options.color
      });
      return options.lineEnding ? report.replaceAll(/\r\n|\r|\n/g, options.lineEnding) : report;
    })
);

export const formatTapReport = Effect.fn('Apex.formatTapReport')(
  (testResult: TestResult, epilog?: string[], lineEnding: ReportLineEnding = '\n') =>
    formatStream('tap', () => formatTapChunks(testResult, epilog, lineEnding))
);

export const formatJUnitReport = Effect.fn('Apex.formatJUnitReport')(
  (testResult: TestResult, options: Pick<HumanReporterOptions, 'detailedCoverage'> = {}) =>
    formatStream('junit', () => formatJUnitChunks(testResult, options.detailedCoverage))
);

/** Returns a chunked Markdown/text report stream; the default timestamp comes from the Effect clock. */
export const formatMarkdownTextReportStream = Effect.fn('Apex.formatMarkdownTextReportStream')(function* (
  testResult: TestResult,
  options: MarkdownTextReporterOptions = {}
) {
  const timestamp = options.timestamp ?? (yield* DateTime.nowAsDate);
  return yield* Effect.try({
    try: () => formatMarkdownTextChunks(testResult, { ...options, timestamp }),
    catch: cause => {
      const format = options.format ?? 'markdown';
      return new ApexReportError({ format, message: causeMessage(cause), cause: causeMessage(cause) });
    }
  });
});

/** Collects the Markdown/text stream for callers that need a complete string. */
export const formatMarkdownTextReport = Effect.fn('Apex.formatMarkdownTextReport')(function* (
  testResult: TestResult,
  options: MarkdownTextReporterOptions = {}
) {
  return yield* formatMarkdownTextReportStream(testResult, options).pipe(
    Effect.flatMap(chunks => collectReportChunks(options.format ?? 'markdown', chunks))
  );
});
