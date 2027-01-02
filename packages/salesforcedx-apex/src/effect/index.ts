/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export { executeAnonymous } from './executeAnonymous.js';
export { ExecuteAnonymousOptionsSchema, ExecuteAnonymousOutcomeSchema } from './schema/executeAnonymous.js';
export type { ExecuteAnonymousOptions, ExecuteAnonymousOutcome } from './schema/executeAnonymous.js';
export { LogCategoryLevelSchema as LogCategoryLevel, LogCategorySchema, LogTypeSchema } from './schema/logging.js';
export { DebugCategorySchema } from './schema/wire/executeAnonymous.js';
export type { DebugCategory, LogCategory, LogType } from '../execute/types.js';
export { ApexDiagnosticSchema, getDiagnostic } from './diagnostics.js';
export { formatSyncResults, runTestSynchronous } from './syncTests.js';
export { transformTestResult } from './testResults.js';
export {
  ApexTestOutcomeSchema,
  ApexTestResultDataSchema,
  ApexTestResultDataRawSchema,
  ApexTestSetupDataSchema,
  TestResultRawSchema,
  TestResultSchema
} from './testTypes.js';
export type { SyncTestConfiguration, TestResult, TestResultRaw } from '../tests/apiTypes.js';
export type { ApexDiagnostic } from './diagnostics.js';
export { SyncTestResultSchema } from './testSchemas.js';
export { SyncTestConfigurationSchema, TestItemSchema } from './schema/testPayloads.js';
export { getOrgWideCoverage, getPerClassCodeCoverage, getAggregateCodeCoverage } from './codeCoverage.js';
export {
  PerClassCoverageSchema,
  CodeCoverageResultSchema,
  AggregateCodeCoverageResultSchema
} from './coverageSchemas.js';
export type { PerClassCoverage, CodeCoverageResult, AggregateCodeCoverageResult } from './coverageSchemas.js';
export {
  ApexCodeCoverageSchema,
  ApexCodeCoverageRecordSchema,
  ApexCodeCoverageAggregateSchema,
  ApexCodeCoverageAggregateRecordSchema,
  ApexOrgWideCoverageSchema
} from './schema/wire/coverage.js';
export type {
  ApexCodeCoverage,
  ApexCodeCoverageRecord,
  ApexCodeCoverageAggregate,
  ApexCodeCoverageAggregateRecord,
  ApexOrgWideCoverage
} from './schema/wire/coverage.js';
export {
  ApexLogBodyFetchError,
  ApexLogQueryError,
  ApexOperationError,
  ApexRequestError,
  ApexResponseDecodeError,
  InvalidSessionError
} from './schema/errors.js';
export { ApexCompileError, ApexRuntimeError, ApexReportError, causeMessage } from './errors.js';
export type { ApexToolingMutationError } from './schema/errors.js';
export { FileOutput, FileOutputError, PartialResultFilesError } from './fileOutput.js';
export { FileOutputLayer } from './nodeFileOutput.js';
export { writeResultFiles } from './writeResultFiles.js';
export type { WriteResultFilesOptions } from './writeResultFiles.js';
export { listLogs, getLogRecords, getLogs, getLogBody, streamLogs } from './logs.js';
export { ApexLogListItem, ApexLogRecordSchema } from './schema/wire/logs.js';
export {
  ApexLogResultSchema,
  ApexLogWithBodySchema,
  EffectApexLogGetOptionsSchema,
  ListLogsOptionsSchema,
  LogStreamEventSchema
} from './schema/logs.js';
export { makeQueryPageRequest } from './queryPageRequest.js';
export type {
  ApexLogResult,
  ApexLogWithBody,
  EffectApexLogGetOptions,
  ListLogsOptions,
  LogStreamEvent
} from './schema/logs.js';
export type { ApexLogRecord } from './schema/wire/logs.js';
export type { StreamLogsOptions } from './logs.js';
export type { ApexLogWriter } from './logs.js';
export { BuildSyncPayloadOptionsSchema, BuildAsyncPayloadOptionsSchema } from './schema/testPayloads.js';
export { buildSyncPayload, buildAsyncPayload } from './testPayloads.js';
export type { BuildSyncPayloadOptions, BuildAsyncPayloadOptions } from './schema/testPayloads.js';
export { TestSuiteSchema, TestSuiteMembershipSchema } from './schema/testSuites.js';
export { retrieveAllSuites, retrieveSuiteId, getTestsInSuite, getApexClassIds, buildSuite } from './testSuites.js';
export type { TestSuite, TestSuiteMembership } from './schema/testSuites.js';
export { createRecord, deleteRecord, updateRecord } from './records.js';
export {
  ApexClassId,
  ApexLogId,
  ApexTestQueueItemId,
  ApexTestResultId,
  ApexTestSuiteId,
  ApexTriggerId,
  AsyncApexJobId as TestRunId,
  DebugLevelId,
  FlowTestResultId,
  OrgId,
  SalesforceId,
  TraceFlagId,
  UserId
} from '@salesforce/effect-schemas/ids';
export { TraceFlagEntityId } from './schema/salesforceId.js';
export {
  changeTraceFlagDebugLevel,
  createDebugLevel,
  createTraceFlag,
  debugLevelCreateFields,
  debugLevelUpdateFields,
  deleteDebugLevel,
  deleteTraceFlag,
  ensureTraceFlag,
  ensureTraceFlagForExisting,
  extendTraceFlag,
  findDebugLevel,
  getDebugLevels,
  getOrCreateDebugLevel,
  getTraceFlagForEntity,
  getTraceFlags,
  traceFlagCreateFields,
  traceFlagExpirationDate,
  traceFlagUpdateFields,
  updateDebugLevel,
  updateTraceFlag
} from './traceFlags.js';
export type { EnsureTraceFlagOptions, UpdateTraceFlagOptions } from './traceFlags.js';
export {
  CreateDebugLevelSchema,
  DebugLevelRecordSchema,
  TraceFlagForEntitySchema,
  TraceFlagLogType,
  TraceFlagRecordSchema,
  UpdateDebugLevelSchema
} from './schema/wire/traceFlags.js';
export type {
  CreateDebugLevel,
  DebugLevelRecord,
  TraceFlagForEntity,
  TraceFlagRecord,
  UpdateDebugLevel
} from './schema/wire/traceFlags.js';
export { AsyncTestOptionsSchema } from './schema/wire/asyncTests.js';
export { AsyncTestProgressSchema, AsyncTestResultSchema, AsyncTestRunEventSchema } from './schema/asyncTests.js';
export { runTestAsynchronous } from './asyncTests.js';
export type { AsyncTestOptions } from './schema/wire/asyncTests.js';
export type { AsyncTestProgress, AsyncTestRunEvent, AsyncTestRunSummary } from './schema/asyncTests.js';
export type { AsyncTestPollingOptions, AsyncTestRun } from './asyncTests.js';
export {
  formatHumanReport,
  formatTapReport,
  formatJUnitReport,
  formatMarkdownTextReport,
  formatMarkdownTextReportStream
} from './reporters.js';
export type { HumanReporterOptions } from './reporters.js';
export type { MarkdownTextReporterOptions, OutputFormat, TestSortOrder } from '../reporters/markdownTextReporter.js';
export { buildCoverageMap, generateCoverageReports, IstanbulReports } from './coverageReports.js';
export type { CoverageReportOptions } from './coverageReports.js';
export type { CoverageSource } from '../reporters/coverageMap.js';
export { DefaultReportOptions, DefaultWatermarks } from '../reporters/coverageOptions.js';
export type { CoverageReporterOptions, CoverageReportFormats } from '../reporters/coverageOptions.js';

export { readAsyncTestResults } from './asyncTestResults.js';
