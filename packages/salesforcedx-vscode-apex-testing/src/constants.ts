/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Duration from 'effect/Duration';

/** VS Code settings section for this extension (SettingsService section arg). */
export const APEX_TESTING_SECTION = 'salesforcedx-vscode-apex-testing';
export const RETRIEVE_TEST_CODE_COVERAGE = 'retrieve-test-code-coverage';
export const APEX_TEST_RESULTS_VIEW_ID = 'sf.apex.test.runResults';
export const APEX_TEST_COVERAGE_TREEMAP_VIEW_ID = 'sf.apex.test.coverageTreemap';
export const APEX_ORG_AGGREGATE_COVERAGE_VIEW_ID = 'sf.apex.org.aggregateCoverage';
export const APEX_ORG_AGGREGATE_COVERAGE_TREEMAP_VIEW_ID = 'sf.apex.org.aggregateCoverageTreemap';
export const TEST_COVERAGE_THRESHOLD_KEY = 'testCoverageThresholdPercent';
export const TEST_PERFORMANCE_THRESHOLD_KEY = 'testPerformanceThresholdMs';
export const DEFAULT_TEST_PERFORMANCE_THRESHOLD_MS = 5000;

export const PASS_RESULT = 'Pass';
export const FAIL_RESULT = 'Fail';
export const SKIP_RESULT = 'Skip';
export const IS_TEST_REG_EXP = /@isTest/i;

// Test item ID prefixes
export const TEST_ID_PREFIXES = {
  SUITE: 'suite:',
  CLASS: 'class:',
  METHOD: 'method:',
  SUITE_CLASS: 'suite-class:',
  NAMESPACE: 'namespace:',
  PACKAGE: 'package:'
} as const;

export const SUITE_PARENT_ID = 'apex-test-suites-parent';

/** Maximum age for test result files to be considered recent (24 hours). */
export const RESULT_MAX_AGE_MS = Duration.toMillis(Duration.days(1));

/** Namespace key for classes with no namespace (Local Namespace) */
export const LOCAL_NAMESPACE_KEY = 'local';

/** Package key for unpackaged metadata under Local Namespace */
export const UNPACKAGED_PACKAGE_KEY = 'unpackaged';

/** Test item ID for the (Unpackaged Metadata) container */
export const UNPACKAGED_PACKAGE_ID = 'package:local:unpackaged';
