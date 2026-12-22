/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ApexTestResultData, TestResult } from '../tests/apiTypes';
import * as Predicate from 'effect/Predicate';
import * as Stream from 'effect/Stream';
import * as String from 'effect/String';
import { formatStartTime, msToSecond } from '../utils/dateUtil.js';
import { escapeXml, xmlCdata } from './escaping.js';
import { junitCoverageProperties, junitTestCaseCoverageProperties } from './junitCoverageProperties.js';

// CLI currently has spaces in multiples of four for junit format.
const tab = '    ';
const timeProperties = new Set(['testExecutionTimeInMs', 'testTotalTimeInMs', 'commandTimeInMs']);
// Properties not in CLI junit spec.
const skippedProperties = new Set(['skipRate', 'totalLines', 'linesCovered']);

function* formatJUnitPropertyChunkIterable(testResult: TestResult, detailedCoverage: boolean): Generator<string, void> {
  yield `${tab}${tab}<properties>\n`;
  for (const [key, value] of Object.entries(testResult.summary)) {
    if (
      skippedProperties.has(key) ||
      Predicate.isNullish(value) ||
      (Predicate.isString(value) && String.isEmpty(value))
    ) {
      continue;
    }
    const propertyName = timeProperties.has(key) ? key.replace('InMs', '') : key;
    const propertyValue = timeProperties.has(key)
      ? `${msToSecond(value)} s`
      : key === 'outcome' && value === 'Passed'
        ? 'Successful'
        : key === 'testStartTime'
          ? formatStartTime(value)
          : value;
    yield `${tab}${tab}${tab}<property name="${escapeXml(propertyName)}" value="${escapeXml(`${propertyValue}`)}"/>\n`;
  }
  if (detailedCoverage) yield* junitCoverageProperties(testResult.codecoverage, tab.repeat(3));
  yield `${tab}${tab}</properties>\n`;
}

function* formatJUnitTestCaseChunkIterable(tests: ApexTestResultData[]): Generator<string, void> {
  for (const test of tests) {
    yield `${tab}${tab}<testcase name="${escapeXml(test.methodName ?? test.apexClass.fullName)}" classname="${escapeXml(test.apexClass.fullName)}" time="${msToSecond(test.runTime)}">\n`;
    yield* junitTestCaseCoverageProperties(test.perClassCoverage, tab);
    if (test.outcome === 'Fail' || test.outcome === 'CompileFail') {
      yield `${tab}${tab}${tab}<failure message="${escapeXml(test.message ?? '')}">`;
      if (test.stackTrace) yield xmlCdata(test.stackTrace);
      yield '</failure>\n';
    }
    yield `${tab}${tab}</testcase>\n`;
  }
}

function* formatJUnitChunkIterable(testResult: TestResult, detailedCoverage: boolean): Generator<string, void> {
  const { summary } = testResult;
  yield '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n';
  yield `${tab}<testsuite name="force.apex" timestamp="${escapeXml(summary.testStartTime)}" hostname="${escapeXml(summary.hostname)}" tests="${summary.testsRan}" failures="${summary.failing}"  errors="0"  time="${msToSecond(summary.testExecutionTimeInMs)}">\n`;
  yield* formatJUnitPropertyChunkIterable(testResult, detailedCoverage);
  yield* formatJUnitTestCaseChunkIterable(testResult.tests);
  yield `${tab}</testsuite>\n</testsuites>\n`;
}

export const formatJUnitChunks = (testResult: TestResult, detailedCoverage = false): Stream.Stream<string> =>
  Stream.fromIterable(formatJUnitChunkIterable(testResult, detailedCoverage));
