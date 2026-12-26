/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { isNonEmpty } from 'effect/String';
import { nls } from '../i18n/index.js';
import { type ApexTestResultData, type CodeCoverageResult, type TestResult } from '../tests/apiTypes.js';
import { createTable, type Row } from '../utils/table.js';
import { getCoveragePercentage } from './markdownTextReporter.js';
import { formatTestTable, type TestTableOptions } from './testTable.js';

const UNCOVERED_LINES_ARRAY_LIMIT = 5;
const COVERAGE_THRESHOLD_PERCENT = 75;
const RED = '31';
const GREEN = '32';
const YELLOW = '33';
const outcomeColors = { Pass: GREEN, Fail: RED, CompileFail: RED, Skip: undefined } as const;

export type HumanFormatOptions = {
  testResult: TestResult;
  detailedCoverage: boolean;
  concise?: boolean;
  showCategory?: boolean;
  color?: boolean;
};

export const formatHuman = ({
  testResult,
  detailedCoverage,
  concise = false,
  showCategory = false,
  color = false
}: HumanFormatOptions): string => {
  const options = { showCategory, detailedCoverage: detailedCoverage && !!testResult.codecoverage, color };
  const failedTests = testResult.tests.filter(test => test.outcome === 'Fail' || test.outcome === 'CompileFail');
  return [
    ...(concise ? [] : [formatTestResults(testResult.tests, testResultsHeader(testResult.summary, options), options)]),
    ...(testResult.codecoverage && !concise ? [formatCodeCoverage(testResult.codecoverage, color)] : []),
    ...(testResult.setup && !concise ? [formatSetup(testResult)] : []),
    formatSummary(testResult.summary, color),
    formatTestResults(failedTests, nls.localize('failedTestsHeader'), options)
  ]
    .filter(isNonEmpty)
    .join((globalThis.process?.platform === 'win32' ? '\r\n' : '\n').repeat(2));
};

const formatSummary = (summary: TestResult['summary'], color: boolean): string => {
  const summaryRowArray: Row[] = [
    { name: nls.localize('outcome'), value: summary.outcome },
    { name: nls.localize('testsRan'), value: summary.testsRan },
    {
      name: nls.localize('testsPassed'),
      value: { text: `${summary.passing} (${summary.passRate})`, ansiStyle: GREEN }
    },
    { name: nls.localize('testsFailed'), value: { text: `${summary.failing} (${summary.failRate})`, ansiStyle: RED } },
    {
      name: nls.localize('testsSkipped'),
      value: { text: `${summary.skipped} (${summary.skipRate})`, ansiStyle: YELLOW }
    },
    ...(summary.testRunId ? [{ name: nls.localize('testRunId'), value: summary.testRunId }] : []),
    { name: nls.localize('testSetupTime'), value: `${summary.testSetupTimeInMs || 0} ms` },
    { name: nls.localize('testExecutionTime'), value: `${summary.testExecutionTimeInMs} ms` },
    { name: nls.localize('testTotalTime'), value: `${summary.testTotalTimeInMs} ms` },
    { name: nls.localize('orgId'), value: summary.orgId },
    ...(summary.username ? [{ name: nls.localize('username'), value: summary.username }] : []),
    ...(summary.orgWideCoverage
      ? [{ name: nls.localize('orgWideCoverage'), value: formatCoverage(summary.orgWideCoverage) }]
      : [])
  ];

  return createTable(
    summaryRowArray,
    [
      { key: 'name', label: nls.localize('nameColHeader') },
      { key: 'value', label: nls.localize('valueColHeader') }
    ],
    nls.localize('testSummaryHeader'),
    color
  );
};

const formatTestResults = (tests: ApexTestResultData[], title: string, options: TestTableOptions): string => {
  const rows = tests.flatMap(test => {
    const ansiColor = outcomeColors[test.outcome];
    const row = {
      name: [test.fullName, test.message, test.stackTrace].filter(Boolean).join('\n'),
      category: test.category ?? '',
      outcome: ansiColor ? { text: ` ${test.outcome} `, ansiStyle: `1;7;${ansiColor}` } : test.outcome,
      runtime: options.detailedCoverage || test.outcome !== 'Fail' ? String(test.runTime) : ''
    };
    return options.detailedCoverage && test.perClassCoverage?.length
      ? test.perClassCoverage.map(coverage => ({
          ...row,
          coveredClassName: coverage.apexClassOrTriggerName,
          coveredClassPercentage: formatCoverage(coverage.percentage)
        }))
      : [row];
  });
  return formatTestTable(rows, title, options);
};

const testResultsHeader = (summary: TestResult['summary'], options: TestTableOptions): string => {
  if (!options.detailedCoverage) return nls.localize('testResultsHeader');
  return summary.testRunId
    ? nls.localize('detailedCodeCovHeader', summary.testRunId)
    : nls.localize('detailedCodeCovHeaderNoRunId');
};

const formatSetup = (testResult: TestResult): string => {
  const testRowArray: Row[] = (testResult.setup ?? []).map(elem => ({
    name: elem.fullName,
    time: `${elem.testSetupTime}`
  }));
  if (testRowArray.length > 0) {
    const header = testResult.summary.testRunId
      ? nls.localize('testSetupResultsHeader').replace('runId', testResult.summary.testRunId)
      : nls.localize('testSetupResultsHeaderNoRunId');
    return createTable(
      testRowArray,
      [
        { key: 'name', label: nls.localize('testSetupMethodNameColHeader') },
        { key: 'time', label: nls.localize('setupTimeColHeader') }
      ],
      header
    );
  }
  return '';
};

const formatCoverage = (text: string): Row[string] => {
  const percentage = getCoveragePercentage(text);
  return percentage === null ? text : { text, ansiStyle: percentage >= COVERAGE_THRESHOLD_PERCENT ? GREEN : RED };
};

const formatCodeCoverage = (codeCoverages: CodeCoverageResult[], color: boolean): string => {
  const codeCovRowArray: Row[] = codeCoverages.map(elem => ({
    name: elem.name,
    percent: formatCoverage(elem.percentage),
    uncoveredLines: formatUncoveredLines(elem.uncoveredLines)
  }));

  return createTable(
    codeCovRowArray,
    [
      { key: 'name', label: nls.localize('classesColHeader') },
      { key: 'percent', label: nls.localize('percentColHeader') },
      { key: 'uncoveredLines', label: nls.localize('uncoveredLinesColHeader') }
    ],
    nls.localize('codeCovHeader'),
    color
  );
};

const formatUncoveredLines = (uncoveredLines: number[]): string =>
  uncoveredLines.length === 0
    ? ''
    : uncoveredLines
        .slice(0, Math.min(uncoveredLines.length, UNCOVERED_LINES_ARRAY_LIMIT))
        .map(line => line.toString())
        .concat(uncoveredLines.length > UNCOVERED_LINES_ARRAY_LIMIT ? ['...'] : [])
        .join(',');
