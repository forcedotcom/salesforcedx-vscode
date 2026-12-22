/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { isNullish, isString } from 'effect/Predicate';
import { isEmpty } from 'effect/String';
import { type TestResult } from '../tests/apiTypes.js';
import { formatStartTime, msToSecond } from '../utils/dateUtil';
import { escapeXml, xmlCdata } from './escaping.js';
import { junitCoverageProperties, junitTestCaseCoverageProperties } from './junitCoverageProperties.js';

// cli currently has spaces in multiples of four for junit format
const tab = '    ';
const timeProperties = new Set(['testExecutionTimeInMs', 'testTotalTimeInMs', 'commandTimeInMs']);
// properties not in cli junit spec
const skippedProperties = new Set(['skipRate', 'totalLines', 'linesCovered']);

const formatJUnitProperties = (summary: TestResult['summary'], coverage?: TestResult['codecoverage']): string =>
  `${tab}${tab}<properties>\n${Object.entries(summary)
    .filter(([key, value]) => !isNullish(value) && !(isString(value) && isEmpty(value)) && !skippedProperties.has(key))
    .map(([key, value]) => {
      const name = timeProperties.has(key) ? key.replace('InMs', '') : key;
      const formattedValue = timeProperties.has(key)
        ? `${msToSecond(typeof value === 'number' ? value : String(value))} s`
        : key === 'outcome' && value === 'Passed'
          ? 'Successful'
          : key === 'testStartTime'
            ? formatStartTime(typeof value === 'string' || typeof value === 'number' ? value : String(value))
            : String(value);
      return `${tab}${tab}${tab}<property name="${escapeXml(name)}" value="${escapeXml(formattedValue)}"/>\n`;
    })
    .join('')}${Array.from(junitCoverageProperties(coverage, tab.repeat(3))).join('')}${tab}${tab}</properties>\n`;

const formatJUnitTestCases = (tests: TestResult['tests']): string =>
  tests
    .map(test => {
      const properties = Array.from(junitTestCaseCoverageProperties(test.perClassCoverage, tab)).join('');
      const failure =
        test.outcome === 'Fail' || test.outcome === 'CompileFail'
          ? `${tab}${tab}${tab}<failure message="${escapeXml(test.message ?? '')}">${test.stackTrace ? xmlCdata(test.stackTrace) : ''}</failure>\n`
          : '';
      return `${tab}${tab}<testcase name="${escapeXml(test.methodName ?? test.apexClass.fullName)}" classname="${escapeXml(String(test.apexClass.fullName))}" time="${msToSecond(test.runTime)}">\n${properties}${failure}${tab}${tab}</testcase>\n`;
    })
    .join('');

export const formatJUnit = ({ summary, tests, codecoverage }: TestResult, detailedCoverage = false): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<testsuites>\n',
    `${tab}<testsuite name="force.apex" `,
    `timestamp="${escapeXml(String(summary.testStartTime))}" `,
    `hostname="${escapeXml(String(summary.hostname))}" `,
    `tests="${summary.testsRan}" `,
    `failures="${summary.failing}"  `,
    'errors="0"  ',
    `time="${msToSecond(summary.testExecutionTimeInMs)}">\n`,
    formatJUnitProperties(summary, detailedCoverage ? codecoverage : undefined),
    formatJUnitTestCases(tests),
    `${tab}</testsuite>\n`,
    '</testsuites>\n'
  ].join('');
