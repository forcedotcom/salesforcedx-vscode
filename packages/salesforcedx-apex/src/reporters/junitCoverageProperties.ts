/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ApexTestResultData, TestResult } from '../tests/apiTypes.js';
import { escapeXml } from './escaping.js';

export function* junitCoverageProperties(coverage: TestResult['codecoverage'], indentation: string): Generator<string> {
  for (const { name, percentage, numLinesCovered, numLinesUncovered } of coverage ?? []) {
    const value = `${percentage} (${numLinesCovered}/${numLinesCovered + numLinesUncovered} lines)`;
    yield `${indentation}<property name="coverage.${escapeXml(name)}" value="${escapeXml(value)}"/>\n`;
  }
}

export function* junitTestCaseCoverageProperties(
  perClassCoverage: ApexTestResultData['perClassCoverage'],
  tab: string
): Generator<string> {
  // The upstream testcase format reports the first per-class coverage record.
  const testCoverage = perClassCoverage?.[0];
  if (!testCoverage) return;

  const { coverage, ...classProperties } = testCoverage;
  const properties = Object.entries(classProperties).filter(([, value]) => value !== '');
  const lineProperties = coverage
    ? ([
        ['coveredLines', coverage.coveredLines.join(',')],
        ['uncoveredLines', coverage.uncoveredLines.join(',')]
      ] as const)
    : [];

  yield `${tab.repeat(3)}<properties>\n`;
  for (const [name, value] of [...properties, ...lineProperties]) {
    yield `${tab.repeat(4)}<property name="${escapeXml(name)}" value="${escapeXml(String(value))}"/>\n`;
  }
  yield `${tab.repeat(3)}</properties>\n`;
}
