/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TestResult } from '../tests/apiTypes.js';
import { escapeXml } from './escaping.js';

export function* junitCoverageProperties(coverage: TestResult['codecoverage'], indentation: string): Generator<string> {
  for (const { name, percentage, numLinesCovered, numLinesUncovered } of coverage ?? []) {
    const value = `${percentage} (${numLinesCovered}/${numLinesCovered + numLinesUncovered} lines)`;
    yield `${indentation}<property name="coverage.${escapeXml(name)}" value="${escapeXml(value)}"/>\n`;
  }
}
