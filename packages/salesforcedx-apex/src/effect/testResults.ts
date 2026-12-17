/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TestCategory, TestResult, TestResultRaw } from '../tests/apiTypes.js';
import { isNotNull, isNotUndefined } from 'effect/Predicate';

export const calculatePercentage = (dividend: number, divisor: number): string =>
  dividend > 0 ? `${((dividend / divisor) * 100).toFixed()}%` : '0%';

// Live sync responses return the bare namespace lowercased ('flowtesting'); docs show 'FlowTesting[.ns]'.
const isFlowTest = (test: string | null): boolean => test?.toLowerCase().startsWith('flowtesting') ?? false;

export const computeTestCategory = (testNamespace: string | null): TestCategory =>
  isFlowTest(testNamespace) ? 'Flow' : 'Apex';

// The empty aggregate ID set means org-wide aggregate records, not zero Apex coverage.
export const isFlowOnlyRun = (tests: TestResultRaw['tests']): boolean =>
  tests.length > 0 && tests.every(test => test.category === 'Flow');

/** Separates setup methods from tests and includes setup time in the total. */
export const transformTestResult = (rawResult: TestResultRaw): TestResult => {
  const regularTests = rawResult.tests.filter(test => test.isTestSetup !== true);
  const setupMethods = rawResult.tests.filter(test => test.isTestSetup === true);

  return {
    summary: {
      ...rawResult.summary,
      testSetupTimeInMs: rawResult.summary.testSetupTimeInMs,
      testTotalTimeInMs: (rawResult.summary.testSetupTimeInMs || 0) + rawResult.summary.testExecutionTimeInMs
    },
    tests: regularTests.map(({ isTestSetup, ...test }) => test),
    setup: setupMethods.map(test => ({
      ...(isNotUndefined(test.id) ? { id: test.id } : {}),
      ...(isNotNull(test.stackTrace) && isNotUndefined(test.stackTrace) ? { stackTrace: test.stackTrace } : {}),
      ...(isNotNull(test.message) && isNotUndefined(test.message) ? { message: test.message } : {}),
      ...(isNotUndefined(test.asyncApexJobId) ? { asyncApexJobId: test.asyncApexJobId } : {}),
      methodName: test.methodName ?? test.apexClass.fullName,
      ...(isNotNull(test.apexLogId) && isNotUndefined(test.apexLogId) ? { apexLogId: test.apexLogId } : {}),
      apexClass: {
        ...(isNotUndefined(test.apexClass.id) ? { id: test.apexClass.id } : {}),
        name: test.apexClass.name,
        ...(isNotNull(test.apexClass.namespacePrefix) && isNotUndefined(test.apexClass.namespacePrefix)
          ? { namespacePrefix: test.apexClass.namespacePrefix }
          : {}),
        fullName: test.apexClass.fullName
      },
      testSetupTime: test.runTime,
      fullName: test.fullName,
      ...(isNotUndefined(test.testTimestamp) ? { testTimestamp: test.testTimestamp } : {}),
      ...(isNotUndefined(test.diagnostic) ? { diagnostic: test.diagnostic } : {})
    })),
    codecoverage: rawResult.codecoverage
  };
};
