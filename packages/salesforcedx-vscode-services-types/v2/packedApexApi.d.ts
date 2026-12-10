/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// Private declaration entry point for the Apex contracts used by Services /v2.
export { ApexLogBodyFetchError } from '@salesforce/apex-node/effect';
export type {
  AsyncTestOptions,
  AsyncTestProgress,
  buildAsyncPayload,
  BuildAsyncPayloadOptions,
  buildSuite,
  buildSyncPayload,
  formatHumanReport,
  getTestsInSuite,
  ListLogsOptions,
  LogStreamEvent,
  OutputFormat,
  readAsyncTestResults,
  retrieveAllSuites,
  runTestAsynchronous,
  runTestSynchronous,
  StreamLogsOptions,
  TestResult,
  TestResultSchema,
  TestSortOrder,
  TestSuite,
  writeResultFiles
} from '@salesforce/apex-node/effect';
export type { ApexDiagnostic, ApexTestResultData } from '@salesforce/apex-node';
