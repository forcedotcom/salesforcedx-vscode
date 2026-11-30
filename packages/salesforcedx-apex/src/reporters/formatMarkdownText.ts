/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ReportData } from './markdownReportTemplate.js';
import type { ApexTestResultData, TestResult } from '../tests/apiTypes.js';
import * as DateTime from 'effect/DateTime';
import * as Order from 'effect/Order';
import * as Stream from 'effect/Stream';
import { escapeHtml, escapeMarkdown } from './escaping.js';
import {
  formatDuration,
  formatTimestamp,
  getCoveragePercentage,
  getSeverityScore,
  getSummaryInfo,
  getTestNameInfo,
  hasPoorCoverage,
  isPoorlyPerforming,
  type MarkdownTextReporterOptions
} from './markdownTextReporter.js';
import { normalizeTextStream } from './normalizeTextStream.js';

const buildReportData = (testResult: TestResult, options: Required<MarkdownTextReporterOptions>): ReportData => {
  const { passed, failed, skipped, total, duration } = getSummaryInfo(testResult.summary);
  const { codeCoverage, performanceThresholdMs, coverageThresholdPercent, sortOrder } = options;
  const descendingNumber: Order.Order<number> = (left, right) => Order.Number(right, left);
  const runtimeOrder = Order.mapInput(descendingNumber, (test: ApexTestResultData) => test.runTime ?? 0);
  const coverageOrder = Order.mapInput(Order.Number, (test: ApexTestResultData) =>
    codeCoverage ? (getCoveragePercentage(test.perClassCoverage?.[0]?.percentage) ?? 100) : 100
  );
  const severityOrder = Order.mapInput(descendingNumber, (test: ApexTestResultData) =>
    getSeverityScore(test, codeCoverage, performanceThresholdMs, coverageThresholdPercent)
  );
  const testOrder =
    sortOrder === 'runtime'
      ? Order.combine(runtimeOrder, coverageOrder)
      : sortOrder === 'coverage'
        ? Order.combine(coverageOrder, runtimeOrder)
        : severityOrder;
  const warningCoverageOrder = Order.mapInput(
    Order.Number,
    (test: ApexTestResultData) => getCoveragePercentage(test.perClassCoverage?.[0]?.percentage) ?? 0
  );
  const coverageTableOrder = Order.mapInput(
    Order.Number,
    (coverage: NonNullable<TestResult['codecoverage']>[number]) => getCoveragePercentage(coverage.percentage) ?? 0
  );
  const sortTests = (tests: ApexTestResultData[]): ApexTestResultData[] => [...tests].sort(testOrder);

  // Build failures data. Section counts come from the full-run summary.
  const failures = (testResult.tests?.filter(test => test.outcome?.toString() === 'Fail') ?? []).map(test => ({
    testName: escapeMarkdown(getTestNameInfo(test).testName),
    ...(test.runTime !== undefined && { duration: formatDuration(test.runTime) }),
    ...(test.message && { message: test.message }),
    ...(test.stackTrace && { stackTrace: test.stackTrace })
  }));
  // Identify poorly performing and poorly covered tests.
  const poorlyPerforming = (
    testResult.tests?.filter(test => isPoorlyPerforming(test.runTime, performanceThresholdMs)) ?? []
  )
    .sort(runtimeOrder)
    .map(test => ({
      testName: escapeMarkdown(getTestNameInfo(test).testName),
      value: test.runTime !== undefined ? formatDuration(test.runTime) : 'N/A',
      type: 'performance' as const
    }));
  const poorlyCovered = (
    codeCoverage
      ? (testResult.tests?.filter(test =>
          hasPoorCoverage(test.perClassCoverage?.[0]?.percentage, coverageThresholdPercent)
        ) ?? [])
      : []
  )
    .sort(warningCoverageOrder)
    .map(test => ({
      testName: escapeMarkdown(getTestNameInfo(test).testName),
      value: String(test.perClassCoverage?.[0]?.percentage ?? 'N/A'),
      type: 'coverage' as const
    }));

  // Build test table data. Table rows are HTML, not Markdown.
  const testTableRows =
    codeCoverage && testResult.tests
      ? sortTests(testResult.tests).map(test => {
          const { fullClassName, testName } = getTestNameInfo(test);
          const outcome = test.outcome?.toString() ?? 'Unknown';
          const coverage = test.perClassCoverage?.[0]?.percentage ?? 'N/A';
          return {
            testName: escapeHtml(testName),
            className: escapeHtml(fullClassName),
            outcome,
            outcomeEmoji: outcome === 'Pass' ? '✅' : outcome === 'Fail' ? '❌' : '⏭️',
            coverage: typeof coverage === 'string' ? coverage : 'N/A',
            runtime: test.runTime !== undefined ? formatDuration(test.runTime) : 'N/A',
            hasWarning:
              isPoorlyPerforming(test.runTime, performanceThresholdMs) ||
              hasPoorCoverage(coverage, coverageThresholdPercent)
          };
        })
      : [];
  // Build passed and skipped tests data.
  const passedTests = sortTests(testResult.tests?.filter(test => test.outcome?.toString() === 'Pass') ?? []).map(
    test => ({
      testName: escapeMarkdown(getTestNameInfo(test).testName),
      ...(test.runTime !== undefined && { runtime: formatDuration(test.runTime) }),
      ...(codeCoverage &&
        test.perClassCoverage?.[0]?.percentage && { coverage: String(test.perClassCoverage[0].percentage) }),
      isSlow: isPoorlyPerforming(test.runTime, performanceThresholdMs),
      hasLowCoverage: codeCoverage && hasPoorCoverage(test.perClassCoverage?.[0]?.percentage, coverageThresholdPercent)
    })
  );
  const skippedTests = (testResult.tests?.filter(test => test.outcome?.toString() === 'Skip') ?? []).map(test => ({
    testName: escapeMarkdown(getTestNameInfo(test).testName)
  }));

  // Coverage table is rendered as HTML <code>, so keep Markdown escapes out.
  const coverageTableRows =
    codeCoverage && testResult.codecoverage
      ? [...testResult.codecoverage].sort(coverageTableOrder).map(coverage => ({
          className: escapeHtml(coverage.name ?? 'Unknown'),
          percentage: coverage.percentage ?? '0%',
          uncoveredLines: (coverage.uncoveredLines ?? []).length > 0 ? coverage.uncoveredLines.join(', ') : 'None'
        }))
      : [];
  return {
    timestamp: formatTimestamp(options.timestamp),
    summary: { total, passed, failed, skipped, duration: formatDuration(duration) },
    failures,
    warnings: { poorlyPerforming, poorlyCovered },
    ...(testTableRows.length > 0 && {
      testTable: {
        rows: testTableRows,
        note: 'Note: Coverage shown is per-test coverage for the class being tested. Overall class coverage is shown in the "Code Coverage by Class" section below.'
      }
    }),
    passedTests,
    skippedTests,
    ...(coverageTableRows.length > 0 && {
      coverageTable: {
        rows: coverageTableRows,
        note: 'This section shows the overall code coverage for each class after all tests have run. This may differ from per-test coverage shown in the table above.'
      }
    })
  };
};

function* renderMarkdown(data: ReportData, options: Required<MarkdownTextReporterOptions>): Generator<string, void> {
  yield '# Apex Test Results\n';
  yield `**Run completed:** ${data.timestamp}\n`;
  yield '\n## Summary\n\n';
  yield `- **Total Tests:** ${data.summary.total}\n`;
  yield `- ✅ **Passed:** ${data.summary.passed}\n`;
  yield `- ❌ **Failed:** ${data.summary.failed}\n`;
  if (data.summary.skipped > 0) yield `- ⏭️ **Skipped:** ${data.summary.skipped}\n`;
  yield `- ⏱️ **Duration:** ${data.summary.duration}\n\n`;
  // Failures section (header uses full-run count from summary).
  if (data.failures.length > 0) {
    yield `## ❌ Failures (${data.summary.failed})\n\n`;
    for (const failure of data.failures) {
      yield `### ${failure.testName}\n\n`;
      if (failure.duration) yield `*Duration: ${failure.duration}*\n\n`;
      if (failure.message) yield `**Error Message**\n\n\`\`\`\n${failure.message}\n\`\`\`\n\n`;
      if (failure.stackTrace) yield `**Stack Trace**\n\n\`\`\`\n${failure.stackTrace}\n\`\`\`\n\n`;
      yield '---\n\n';
    }
  }
  // Warnings section.
  if (data.warnings.poorlyPerforming.length > 0 || data.warnings.poorlyCovered.length > 0) {
    yield '## ⚠️ Test Quality Warnings\n\n';
  }
  if (data.warnings.poorlyPerforming.length > 0) {
    yield `### 🐌 Poorly Performing Tests (${data.warnings.poorlyPerforming.length})\n\n`;
    yield `*Tests taking longer than ${formatDuration(options.performanceThresholdMs)} (sorted by runtime, slowest first)*\n\n`;
    for (const test of data.warnings.poorlyPerforming) yield `- **${test.testName}** - **${test.value}**\n`;
    yield '\n';
  }
  if (data.warnings.poorlyCovered.length > 0) {
    yield `### 📉 Poorly Covered Tests (${data.warnings.poorlyCovered.length})\n\n`;
    yield `*Tests with coverage below ${options.coverageThresholdPercent}%*\n\n`;
    for (const test of data.warnings.poorlyCovered) yield `- **${test.testName}** - ${test.value} coverage\n`;
    yield '\n';
  }
  // Test results table with coverage.
  if (data.testTable && data.testTable.rows.length > 0) {
    yield '## Test Results with Coverage\n\n';
    if (data.testTable.note) yield `*${data.testTable.note}*\n\n`;
    yield '<table style="width: 100%; border-collapse: collapse;">\n<thead>\n<tr style="border-bottom: 2px solid;">\n';
    yield '<th style="text-align: left; padding: 8px; width: 45%;">Test Name</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 20%;">Class Being Tested</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 12%;">Outcome</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 10%;">Per-Test Coverage</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 13%;">Runtime</th>\n</tr>\n</thead>\n<tbody>\n';
    for (const row of data.testTable.rows) {
      yield '<tr style="border-bottom: 1px solid #ddd;">\n';
      yield `<td style="padding: 8px;"><code>${row.testName}</code>${row.hasWarning ? ' ⚠️' : ''}</td>\n`;
      yield `<td style="padding: 8px;">${row.className}</td>\n`;
      yield `<td style="padding: 8px;">${row.outcomeEmoji} ${row.outcome}</td>\n`;
      yield `<td style="${row.coverage && row.hasWarning ? 'padding: 8px; font-weight: bold; color: #d32f2f;' : 'padding: 8px;'}">${row.coverage || 'N/A'}</td>\n`;
      yield `<td style="${row.hasWarning ? 'padding: 8px; font-weight: bold; color: #d32f2f;' : 'padding: 8px;'}">${row.runtime}</td>\n`;
      yield '</tr>\n';
    }
    yield '</tbody>\n</table>\n\n';
  }
  // Passed tests section (header uses full-run count from summary).
  if (data.passedTests.length > 0) {
    yield `## ✅ Passed Tests (${data.summary.passed})\n\n`;
    for (const test of data.passedTests) {
      yield `- ${test.testName}`;
      if (test.runtime) yield test.isSlow ? ` (🐌 **${test.runtime}** - slow)` : ` (${test.runtime})`;
      if (test.coverage) {
        yield test.hasLowCoverage ? ` (📉 **${test.coverage}** coverage - low)` : ` - ${test.coverage} coverage`;
      }
      yield '\n';
    }
    yield '\n';
  }
  // Skipped tests section (header uses full-run count from summary).
  if (data.skippedTests.length > 0) {
    yield `## ⏭️ Skipped Tests (${data.summary.skipped})\n\n`;
    for (const test of data.skippedTests) yield `- ${test.testName}\n`;
    yield '\n';
  }
  // Code coverage table.
  if (data.coverageTable && data.coverageTable.rows.length > 0) {
    yield '## Code Coverage by Class\n\n';
    if (data.coverageTable.note) yield `*${data.coverageTable.note}*\n\n`;
    yield '<table style="width: 100%; border-collapse: collapse;">\n<thead>\n<tr style="border-bottom: 2px solid;">\n';
    yield '<th style="text-align: left; padding: 8px; width: 30%;">Class</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 15%;">Coverage</th>\n';
    yield '<th style="text-align: left; padding: 8px; width: 55%;">Uncovered Lines</th>\n</tr>\n</thead>\n<tbody>\n';
    for (const row of data.coverageTable.rows) {
      yield '<tr style="border-bottom: 1px solid #ddd;">\n';
      yield `<td style="padding: 8px;"><code>${row.className}</code></td>\n`;
      yield `<td style="padding: 8px;">${row.percentage}</td>\n`;
      yield `<td style="padding: 8px;">${row.uncoveredLines}</td>\n</tr>\n`;
    }
    yield '</tbody>\n</table>\n\n';
  }
}

function* renderText(data: ReportData): Generator<string, void> {
  yield 'Apex Test Results\n==================\n\n';
  yield `Run completed: ${data.timestamp}\n\n`;
  // Summary.
  yield 'Summary:\n';
  yield `  Passed:  ${data.summary.passed}\n`;
  yield `  Failed:  ${data.summary.failed}\n`;
  yield `  Skipped: ${data.summary.skipped}\n`;
  yield `  Total:   ${data.summary.total}\n`;
  yield `  Duration: ${data.summary.duration}\n\n`;
  // Failures section.
  if (data.failures.length > 0) {
    yield 'Failures:\n=========\n\n';
    for (const failure of data.failures) {
      yield `${failure.testName}\n${'-'.repeat(failure.testName.length)}\n`;
      if (failure.message) yield `Error:\n${failure.message}\n\n`;
      if (failure.stackTrace) yield `Stack Trace:\n${failure.stackTrace}\n\n`;
      if (failure.duration) yield `Duration: ${failure.duration}\n\n`;
      yield '\n';
    }
  }
  // Passed tests section.
  if (data.passedTests.length > 0) {
    yield 'Passed Tests:\n==============\n\n';
    for (const test of data.passedTests) yield `  - ${test.testName}${test.runtime ? ` (${test.runtime})` : ''}\n`;
    yield '\n';
  }
  // Skipped tests section.
  if (data.skippedTests.length > 0) {
    yield 'Skipped Tests:\n===============\n\n';
    for (const test of data.skippedTests) yield `  - ${test.testName}\n`;
    yield '\n';
  }
  // Code coverage by class section.
  if (data.coverageTable && data.coverageTable.rows.length > 0) {
    yield 'Code Coverage by Class:\n=======================\n\n';
    for (const row of data.coverageTable.rows) {
      yield `  ${row.className}: ${row.percentage} (Uncovered: ${row.uncoveredLines})\n`;
    }
    yield '\n';
  }
}

const formatMarkdownTextChunkIterable = (
  testResult: TestResult,
  options: MarkdownTextReporterOptions = {}
): Generator<string, void> => {
  const defaults = {
    format: options.format ?? 'markdown',
    sortOrder: options.sortOrder ?? 'runtime',
    performanceThresholdMs: options.performanceThresholdMs ?? 5000,
    coverageThresholdPercent: options.coverageThresholdPercent ?? 75,
    codeCoverage: options.codeCoverage ?? false,
    timestamp: options.timestamp ?? DateTime.nowUnsafe().pipe(DateTime.toDateUtc),
    lineEnding: options.lineEnding ?? '\n'
  };
  const data = buildReportData(testResult, defaults);
  return defaults.format === 'markdown' ? renderMarkdown(data, defaults) : renderText(data);
};

export const formatMarkdownTextChunks = (
  testResult: TestResult,
  options: MarkdownTextReporterOptions = {}
): Stream.Stream<string> =>
  normalizeTextStream(
    Stream.fromIterable(formatMarkdownTextChunkIterable(testResult, options)),
    options.lineEnding ?? '\n'
  );
