/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export { ExecuteService } from './execute/executeService';
export { LogService } from './logs/logService';
export { formatJUnit } from './reporters/junitFormatting';
export { formatTap } from './reporters/tapFormatting';
export { formatHuman } from './reporters/humanFormatting';
export type { HumanFormatOptions } from './reporters/humanFormatting';
export { CoverageReporter } from './reporters/coverageReporter';
export { DefaultReportOptions, DefaultWatermarks } from './reporters/coverageOptions';
export { CancellationTokenSource } from './tests/cancellation';
export { TestService } from './tests/testService';

export type { TestLevel } from '@salesforce/effect-schemas/api/metadataApi' with { 'resolution-mode': 'import' };
export { LOG_CATEGORIES, LOG_CATEGORY_LEVELS, LOG_TYPES } from './execute/types';
export type {
  ExecuteAnonymousResponse,
  ApexExecuteOptions,
  DebugCategory,
  LogCategory,
  LogCategoryLevel,
  LogType
} from './execute/types';
export type { ApexLogGetOptions, ApexLogGetStreamOptions, LogRecord, LogResult, LogStreamResult } from './logs/types';
export type { CoverageReporterOptions, CoverageReportFormats } from './reporters/coverageOptions';
export type { MarkdownTextReporterOptions, OutputFormat, TestSortOrder } from './reporters/markdownTextReporter';
export type { CancellationToken } from './tests/cancellation';
export type {
  ApexCodeCoverage,
  ApexCodeCoverageRecord,
  ApexCodeCoverageAggregate,
  ApexCodeCoverageAggregateRecord,
  ApexTestQueueItem,
  ApexTestQueueItemRecord,
  ApexTestQueueItemStatus,
  ApexTestOutcome,
  ApexTestProgressReporter,
  ApexTestProgressValue,
  ApexTestResultData,
  ApexTestResultDataRaw,
  ApexTestRunResultStatus,
  ApexTestSetupData,
  AsyncTestArrayConfiguration,
  AsyncTestConfiguration,
  CodeCoverageResult,
  OutputDirConfig,
  ResultFormat,
  SyncTestConfiguration,
  TestCategory,
  TestItem,
  TestResult,
  TestResultRaw,
  TestRunIdResult,
  PerClassCoverage
} from './tests/apiTypes';
export type { ApexDiagnostic, CommonOptions, LogLevel } from './utils/types';
