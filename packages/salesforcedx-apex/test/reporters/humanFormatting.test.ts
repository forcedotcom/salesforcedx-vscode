/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { formatHuman } from '../../src';
import {
  successResult,
  testResults,
  coverageResult,
  coverageFailResult,
  setupResult,
  testResultsWithCategory,
  coverageResultWithCategory,
  coverageFailResultWithCategory
} from './testResults';
import { normalizeFormatterOutput } from './formattingSnapshot';

const expectSnapshot = (output: string): void => {
  expect(normalizeFormatterOutput(output)).toMatchSnapshot();
};

describe('Human Formatting Tests', () => {
  it('formats test failures', () => expectSnapshot(formatHuman({ testResult: testResults, detailedCoverage: false })));

  it('formats passing tests', () =>
    expectSnapshot(formatHuman({ testResult: successResult, detailedCoverage: false })));

  it('formats code coverage', () =>
    expectSnapshot(formatHuman({ testResult: coverageResult, detailedCoverage: false })));

  it('formats setup methods', () => expectSnapshot(formatHuman({ testResult: setupResult, detailedCoverage: false })));

  it('omits setup details when there are no setup methods', () =>
    expectSnapshot(formatHuman({ testResult: successResult, detailedCoverage: false })));

  it('omits setup details in concise mode', () =>
    expectSnapshot(formatHuman({ testResult: setupResult, detailedCoverage: false, concise: true })));

  it('formats detailed coverage', () =>
    expectSnapshot(formatHuman({ testResult: coverageResult, detailedCoverage: true })));

  it('formats failures with detailed coverage', () =>
    expectSnapshot(formatHuman({ testResult: coverageFailResult, detailedCoverage: true })));

  it('omits passing tests in concise mode', () =>
    expectSnapshot(formatHuman({ testResult: testResults, detailedCoverage: false, concise: true })));

  it('omits overall coverage in concise mode', () =>
    expectSnapshot(formatHuman({ testResult: coverageFailResult, detailedCoverage: true, concise: true })));

  // Tests for showCategory functionality
  it('shows test categories when enabled', () =>
    expectSnapshot(formatHuman({ testResult: testResultsWithCategory, detailedCoverage: false, showCategory: true })));

  it('omits test categories when disabled', () =>
    expectSnapshot(formatHuman({ testResult: testResultsWithCategory, detailedCoverage: false, showCategory: false })));

  it('shows categories in detailed coverage when enabled', () =>
    expectSnapshot(
      formatHuman({ testResult: coverageResultWithCategory, detailedCoverage: true, showCategory: true })
    ));

  it('omits categories in detailed coverage when disabled', () =>
    expectSnapshot(
      formatHuman({ testResult: coverageResultWithCategory, detailedCoverage: true, showCategory: false })
    ));

  it('shows categories in concise mode when enabled', () =>
    expectSnapshot(
      formatHuman({ testResult: testResultsWithCategory, detailedCoverage: false, concise: true, showCategory: true })
    ));

  it('shows categories in concise detailed coverage', () =>
    expectSnapshot(
      formatHuman({
        testResult: coverageFailResultWithCategory,
        detailedCoverage: true,
        concise: true,
        showCategory: true
      })
    ));
});
