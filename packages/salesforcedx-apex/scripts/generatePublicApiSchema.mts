/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { LogCategoryLevelSchema, LogCategorySchema, LogTypeSchema } from '../out/src/effect/schema/logging.js';
import type {
  ApexCodeCoverage,
  ApexCodeCoverageAggregate,
  ApexCodeCoverageAggregateRecord,
  ApexCodeCoverageRecord,
  ApexDiagnostic,
  ApexExecuteOptions,
  ApexLogGetOptions,
  ApexTestOutcome,
  ApexTestProgressValue,
  ApexTestQueueItem,
  ApexTestQueueItemRecord,
  ApexTestQueueItemStatus,
  ApexTestResultData,
  ApexTestResultDataRaw,
  ApexTestRunResultStatus,
  ApexTestSetupData,
  AsyncTestArrayConfiguration,
  AsyncTestConfiguration,
  CodeCoverageResult,
  CommonOptions,
  DebugCategory,
  ExecuteAnonymousResponse,
  LogCategory,
  LogCategoryLevel,
  LogLevel,
  LogRecord,
  LogResult,
  LogType,
  OutputDirConfig,
  PerClassCoverage,
  ResultFormat,
  SyncTestConfiguration,
  TestCategory,
  TestItem,
  TestLevel,
  TestResult,
  TestResultRaw,
  TestRunIdResult
} from '../out/src/index.js';
import * as WireId from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as Prettier from 'prettier';
import {
  ApexClassId,
  ApexCodeCoverageAggregateRecordSchema,
  ApexCodeCoverageAggregateSchema,
  ApexCodeCoverageRecordSchema,
  ApexCodeCoverageSchema,
  ApexDiagnosticSchema,
  ApexLogId,
  AggregateCodeCoverageResultSchema,
  ApexTestOutcomeSchema,
  ApexTestResultDataRawSchema,
  ApexTestResultDataSchema,
  ApexTestSetupDataSchema,
  ApexTestSuiteId,
  ApexCompileError,
  ApexOperationError,
  ApexOrgWideCoverageSchema,
  ApexResponseDecodeError,
  ApexReportError,
  ApexRuntimeError,
  AsyncTestOptionsSchema,
  AsyncTestProgressSchema,
  AsyncTestResultSchema,
  AsyncTestRunEventSchema,
  BuildSyncPayloadOptionsSchema,
  BuildAsyncPayloadOptionsSchema,
  CodeCoverageResultSchema,
  PerClassCoverageSchema,
  SyncTestConfigurationSchema,
  SyncTestResultSchema,
  TestItemSchema,
  TestResultRawSchema,
  TestResultSchema,
  TestSuiteSchema,
  TestSuiteMembershipSchema,
  TestRunId,
  SalesforceId,
  ExecuteAnonymousOptionsSchema,
  ExecuteAnonymousOutcomeSchema,
  type BuildSyncPayloadOptions
} from '../out/src/effect/index.js';
import { ApexLogDateRangeSchema } from '../out/src/effect/schema/logs.js';
import { ApexClassIdsSchema, ApexTestSuiteIdsSchema } from '../out/src/effect/schema/salesforceId.js';
import { ApexTestRunResultStatusSchema, TestCategorySchema, TestLevelSchema } from '../out/src/effect/testTypes.js';

// JSON omits absent fields; V4's optional() JSON codec would instead admit null.
const optional = Schema.optionalKey;
const StringArray = Schema.Array(Schema.String);

const LogLevelSchema = Schema.Literals(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).annotate({
  identifier: 'LogLevel'
});

const CommonOptionsSchema = Schema.Struct({
  json: optional(Schema.Boolean),
  loglevel: optional(LogLevelSchema)
}).annotate({ identifier: 'CommonOptions' });

type DebugCategorySchema = typeof ExecuteAnonymousOptionsSchema.fields.debugCategories.schema.value;

const ApexExecuteOptionsSchema = ExecuteAnonymousOptionsSchema.annotate({ identifier: 'ApexExecuteOptions' });

const ExecuteAnonymousResponseSchema = Schema.Struct({
  compiled: Schema.Boolean,
  success: Schema.Boolean,
  logs: optional(Schema.String),
  diagnostic: ApexDiagnosticSchema.pipe(Schema.Array, optional)
}).annotate({ identifier: 'ExecuteAnonymousResponse' });

const ApexLogGetOptionsSchema = Schema.Struct({
  json: optional(Schema.Boolean),
  loglevel: optional(LogLevelSchema),
  numberOfLogs: optional(Schema.Finite),
  logId: optional(ApexLogId),
  dateRange: optional(ApexLogDateRangeSchema),
  outputDir: optional(Schema.String)
}).annotate({ identifier: 'ApexLogGetOptions' });

const ToolingAttributes = optional(Schema.Record(Schema.String, Schema.Unknown));
const LogUserSchema = Schema.Struct({
  attributes: ToolingAttributes,
  Name: optional(Schema.NullOr(Schema.String))
});
const LogRecordSchema = Schema.Struct({
  Id: ApexLogId,
  attributes: ToolingAttributes,
  Application: optional(Schema.NullOr(Schema.String)),
  DurationMilliseconds: optional(Schema.NullOr(Schema.Number)),
  Location: optional(Schema.NullOr(Schema.String)),
  LogLength: Schema.Number,
  LogUserId: optional(Schema.NullOr(Schema.String)),
  LogUser: optional(LogUserSchema),
  Operation: optional(Schema.NullOr(Schema.String)),
  Request: optional(Schema.NullOr(Schema.String)),
  StartTime: Schema.String,
  Status: Schema.String
}).annotate({ identifier: 'LogRecord' });

const LogResultSchema = Schema.Struct({
  logPath: optional(Schema.String),
  log: Schema.String
}).annotate({ identifier: 'LogResult' });

const ResultFormatSchema = Schema.Literals(['junit', 'tap', 'json', 'human', 'markdown', 'text']).annotate({
  identifier: 'ResultFormat'
});

const AsyncTestConfigurationSchema = Schema.Struct({
  classNames: optional(Schema.String),
  classids: optional(ApexClassIdsSchema),
  suiteNames: optional(Schema.String),
  suiteids: optional(ApexTestSuiteIdsSchema),
  maxFailedTests: optional(Schema.Finite),
  testLevel: TestLevelSchema,
  skipCodeCoverage: optional(Schema.Boolean),
  exitOnTestRunId: optional(Schema.Boolean),
  category: optional(StringArray)
}).annotate({ identifier: 'AsyncTestConfiguration' });

const AsyncTestArrayConfigurationSchema = Schema.Struct({
  tests: Schema.Array(TestItemSchema),
  maxFailedTests: optional(Schema.Finite),
  testLevel: TestLevelSchema,
  exitOnTestRunId: optional(Schema.Boolean),
  skipCodeCoverage: optional(Schema.Boolean),
  category: optional(StringArray)
}).annotate({ identifier: 'AsyncTestArrayConfiguration' });

const OutputDirConfigSchema = Schema.Struct({
  dirPath: Schema.String,
  resultFormats: ResultFormatSchema.pipe(Schema.Array, optional),
  fileInfos: Schema.Struct({
    filename: Schema.String,
    content: Schema.Union([Schema.String, Schema.ObjectKeyword])
  }).pipe(Schema.Array, optional)
}).annotate({ identifier: 'OutputDirConfig' });

const TestRunIdResultSchema = Schema.Struct({ testRunId: TestRunId }).annotate({ identifier: 'TestRunIdResult' });

const ApexTestQueueItemStatusSchema = Schema.Literals([
  'Holding',
  'Queued',
  'Preparing',
  'Processing',
  'Aborted',
  'Completed',
  'Failed'
]).annotate({ identifier: 'ApexTestQueueItemStatus' });

const ApexTestQueueItemRecordSchema = Schema.Struct({
  Id: WireId.ApexTestQueueItemId,
  Status: ApexTestQueueItemStatusSchema,
  ApexClassId: Schema.NullOr(ApexClassId),
  TestRunResultId: Schema.optional(SalesforceId)
}).annotate({ identifier: 'ApexTestQueueItemRecord' });

const ApexTestQueueItemSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Finite,
  records: Schema.Array(ApexTestQueueItemRecordSchema)
}).annotate({ identifier: 'ApexTestQueueItem' });

const ApexTestProgressValueSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('StreamingClientProgress'),
    value: Schema.Literals(['streamingTransportUp', 'streamingTransportDown']),
    message: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('StreamingClientProgress'),
    value: Schema.Literal('streamingProcessingTestRun'),
    testRunId: TestRunId,
    message: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('PollingClientProgress'),
    value: Schema.Literal('pollingProcessingTestRun'),
    testRunId: TestRunId,
    message: Schema.String,
    classesCompleted: Schema.Finite,
    classesEnqueued: Schema.Finite
  }),
  Schema.Struct({ type: Schema.Literal('TestQueueProgress'), value: ApexTestQueueItemSchema }),
  Schema.Struct({
    type: Schema.Literal('FormatTestResultProgress'),
    value: Schema.Literals(['retrievingTestRunSummary', 'queryingForAggregateCodeCoverage']),
    message: Schema.String
  }),
  Schema.Struct({
    type: Schema.Literal('AbortTestRunProgress'),
    value: Schema.Literals(['abortingTestRun', 'abortingTestRunRequested']),
    message: Schema.String,
    testRunId: TestRunId
  })
]).annotate({ identifier: 'ApexTestProgressValue' });

const jsonMaxFailedTests = optional(SyncTestConfigurationSchema.fields.maxFailedTests.schema.members[0]);

const PublicApiSchema = Schema.Union([
  // The public JSON contract describes the decoded results.
  Schema.toType(ApexCodeCoverageSchema),
  Schema.toType(ApexCodeCoverageAggregateSchema),
  Schema.toType(ApexCodeCoverageAggregateRecordSchema),
  Schema.toType(ApexCodeCoverageRecordSchema),
  ApexDiagnosticSchema,
  ApexExecuteOptionsSchema,
  ApexLogGetOptionsSchema,
  ApexTestProgressValueSchema,
  ApexTestQueueItemSchema,
  ApexTestQueueItemRecordSchema,
  ApexTestQueueItemStatusSchema,
  ApexTestResultDataSchema,
  ApexTestResultDataRawSchema,
  ApexTestOutcomeSchema,
  ApexTestRunResultStatusSchema,
  ApexTestSetupDataSchema,
  Schema.Struct({
    ...ApexCompileError.fields,
    line: Schema.Finite,
    column: Schema.Finite,
    logBody: optional(Schema.String)
  }).annotate({
    identifier: 'ApexCompileError'
  }),
  Schema.Struct({ ...ApexOperationError.fields, cause: optional(Schema.String) }).annotate({
    identifier: 'ApexOperationError'
  }),
  Schema.Struct({ ...ApexResponseDecodeError.fields, cause: optional(Schema.String) }).annotate({
    identifier: 'ApexResponseDecodeError'
  }),
  Schema.Struct({
    ...ApexRuntimeError.fields,
    line: Schema.Finite,
    column: Schema.Finite,
    logBody: optional(Schema.String)
  }).annotate({
    identifier: 'ApexRuntimeError'
  }),
  Schema.Struct({ ...ApexReportError.fields }).annotate({ identifier: 'ApexReportError' }),
  AggregateCodeCoverageResultSchema,
  AsyncTestArrayConfigurationSchema,
  AsyncTestConfigurationSchema,
  AsyncTestOptionsSchema,
  AsyncTestProgressSchema,
  AsyncTestResultSchema,
  AsyncTestRunEventSchema,
  // JSON generation already represents an optional value as nullable; avoid duplicate null alternatives.
  Schema.toType(
    BuildAsyncPayloadOptionsSchema.mapFields(fields => ({ ...fields, maxFailedTests: jsonMaxFailedTests })).annotate({
      identifier: 'BuildAsyncPayloadOptions'
    })
  ),
  BuildSyncPayloadOptionsSchema.mapFields(fields => ({ ...fields, maxFailedTests: jsonMaxFailedTests }), {
    unsafePreserveChecks: true
  }),
  CodeCoverageResultSchema,
  CommonOptionsSchema,
  ExecuteAnonymousOptionsSchema,
  Schema.Struct({
    ...ExecuteAnonymousOutcomeSchema.fields,
    logBody: optional(ExecuteAnonymousOutcomeSchema.fields.logBody.schema.members[0])
  }).annotate({
    identifier: 'ExecuteAnonymousOutcome'
  }),
  ExecuteAnonymousResponseSchema,
  LogLevelSchema,
  LogRecordSchema,
  LogResultSchema,
  OutputDirConfigSchema,
  ApexOrgWideCoverageSchema,
  PerClassCoverageSchema,
  SyncTestResultSchema,
  ResultFormatSchema,
  ApexTestSuiteId,
  SyncTestConfigurationSchema,
  TestSuiteSchema,
  TestSuiteMembershipSchema,
  TestCategorySchema.annotate({ identifier: 'TestCategory' }),
  TestItemSchema,
  TestLevelSchema,
  TestResultSchema,
  TestResultRawSchema,
  TestRunIdResultSchema
]).annotate({
  title: '@salesforce/apex-node public JSON API',
  description: 'JSON-representable values accepted or returned by the supported @salesforce/apex-node API.'
});

type JsonContract<T> = T extends Buffer
  ? { type: 'Buffer'; data: number[] }
  : T extends readonly (infer Item)[]
    ? JsonContract<Item>[]
    : T extends object
      ? { -readonly [Key in keyof T]: JsonContract<T[Key]> }
      : T;

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? (<Value>() => Value extends Right ? 1 : 2) extends <Value>() => Value extends Left ? 1 : 2
      ? true
      : false
    : false;
type Matches<Contract, Definition extends Schema.Codec<unknown, unknown>> = Equal<
  JsonContract<Contract>,
  JsonContract<Schema.Codec.Encoded<Definition>>
>;
type PublicContractChecks = {
  ApexCodeCoverage: Matches<ApexCodeCoverage, typeof ApexCodeCoverageSchema>;
  ApexCodeCoverageAggregate: Matches<ApexCodeCoverageAggregate, typeof ApexCodeCoverageAggregateSchema>;
  ApexCodeCoverageAggregateRecord: Matches<
    ApexCodeCoverageAggregateRecord,
    typeof ApexCodeCoverageAggregateRecordSchema
  >;
  ApexCodeCoverageRecord: Matches<ApexCodeCoverageRecord, typeof ApexCodeCoverageRecordSchema>;
  ApexDiagnostic: Matches<ApexDiagnostic, typeof ApexDiagnosticSchema>;
  ApexExecuteOptions: Matches<ApexExecuteOptions, typeof ApexExecuteOptionsSchema>;
  ApexLogGetOptions: Matches<ApexLogGetOptions, typeof ApexLogGetOptionsSchema>;
  ApexTestOutcome: Matches<ApexTestOutcome, typeof ApexTestOutcomeSchema>;
  ApexTestProgressValue: Matches<ApexTestProgressValue, typeof ApexTestProgressValueSchema>;
  ApexTestQueueItem: Matches<ApexTestQueueItem, typeof ApexTestQueueItemSchema>;
  ApexTestQueueItemRecord: Matches<ApexTestQueueItemRecord, typeof ApexTestQueueItemRecordSchema>;
  ApexTestQueueItemStatus: Matches<ApexTestQueueItemStatus, typeof ApexTestQueueItemStatusSchema>;
  ApexTestResultData: Matches<ApexTestResultData, typeof ApexTestResultDataSchema>;
  ApexTestResultDataRaw: Matches<ApexTestResultDataRaw, typeof ApexTestResultDataRawSchema>;
  ApexTestRunResultStatus: Matches<ApexTestRunResultStatus, typeof ApexTestRunResultStatusSchema>;
  ApexTestSetupData: Matches<ApexTestSetupData, typeof ApexTestSetupDataSchema>;
  BuildSyncPayloadOptions: Matches<BuildSyncPayloadOptions, typeof BuildSyncPayloadOptionsSchema>;
  AsyncTestArrayConfiguration: Matches<AsyncTestArrayConfiguration, typeof AsyncTestArrayConfigurationSchema>;
  AsyncTestConfiguration: Matches<AsyncTestConfiguration, typeof AsyncTestConfigurationSchema>;
  CodeCoverageResult: Matches<CodeCoverageResult, typeof CodeCoverageResultSchema>;
  CommonOptions: Matches<CommonOptions, typeof CommonOptionsSchema>;
  DebugCategory: Matches<DebugCategory, DebugCategorySchema>;
  ExecuteAnonymousResponse: Matches<ExecuteAnonymousResponse, typeof ExecuteAnonymousResponseSchema>;
  LogCategory: Matches<LogCategory, typeof LogCategorySchema>;
  LogCategoryLevel: Matches<LogCategoryLevel, typeof LogCategoryLevelSchema>;
  LogLevel: Matches<LogLevel, typeof LogLevelSchema>;
  LogRecord: Matches<LogRecord, typeof LogRecordSchema>;
  LogResult: Matches<LogResult, typeof LogResultSchema>;
  LogType: Matches<LogType, typeof LogTypeSchema>;
  OutputDirConfig: Matches<OutputDirConfig, typeof OutputDirConfigSchema>;
  PerClassCoverage: Matches<PerClassCoverage, typeof PerClassCoverageSchema>;
  ResultFormat: Matches<ResultFormat, typeof ResultFormatSchema>;
  SyncTestConfiguration: Matches<SyncTestConfiguration, typeof SyncTestConfigurationSchema>;
  TestCategory: Matches<TestCategory, typeof TestCategorySchema>;
  TestItem: Matches<TestItem, typeof TestItemSchema>;
  TestLevel: Matches<TestLevel, typeof TestLevelSchema>;
  TestResult: Matches<TestResult, typeof TestResultSchema>;
  TestResultRaw: Matches<TestResultRaw, typeof TestResultRawSchema>;
  TestRunIdResult: Matches<TestRunIdResult, typeof TestRunIdResultSchema>;
};
type FailedContracts = {
  [Contract in keyof PublicContractChecks]: PublicContractChecks[Contract] extends true ? never : Contract;
}[keyof PublicContractChecks];

const publicContractChecks: Record<FailedContracts, true> = {};
void publicContractChecks;

const schemaPath = join(import.meta.dirname, '..', 'schemas', 'public-api.schema.json');

// ID patterns live only in this generated contract; runtime schemas delegate validation to the shared wire schemas.
const wirePattern = (wire: Schema.Schema<string>): string => {
  const sources: string[] = [];
  for (const check of wire.ast.checks ?? []) {
    const filters = 'checks' in check ? check.checks : [check];
    for (const filter of filters) {
      const payload = filter.annotations?.representation?.payload;
      if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
        const source = Object.entries(payload).find(([key]) => key === 'source')?.[1];
        if (typeof source === 'string') sources.push(source);
      }
    }
  }
  const pattern = sources.at(-1);
  if (pattern === undefined) throw new Error('Shared Salesforce ID schema has no pattern annotation');
  return pattern;
};
const csvPattern = (wire: Schema.Schema<string>): string => {
  const inner = wirePattern(wire).replace(/^\^/, '').replace(/\$$/, '');
  return `^${inner}(?:,${inner})*$`;
};
const idPatterns: Record<string, Schema.Schema<string>> = {
  ApexClassId: WireId.ApexClassId,
  ApexTriggerId: WireId.ApexTriggerId,
  ApexLogId: WireId.ApexLogId,
  AsyncApexJobId: WireId.AsyncApexJobId,
  ApexTestQueueItemId: WireId.ApexTestQueueItemId,
  SalesforceId: WireId.SalesforceId,
  ApexTestResultId: WireId.ApexTestResultId,
  FlowTestResultId: WireId.FlowTestResultId,
  FlowVersionId: WireId.FlowVersionId,
  ApexTestSuiteId: WireId.ApexTestSuiteId,
  OrgId: WireId.OrgId,
  UserId: WireId.UserId,
  DebugLevelId: WireId.DebugLevelId,
  TraceFlagId: WireId.TraceFlagId
};
const listPatterns: Record<string, Schema.Schema<string>> = {
  classids: WireId.ApexClassId,
  suiteids: WireId.ApexTestSuiteId
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const applyListPatterns = (node: unknown): void => {
  if (Array.isArray(node)) {
    node.forEach(applyListPatterns);
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const wire = listPatterns[key];
    if (wire !== undefined && isRecord(value)) {
      const target = Array.isArray(value['anyOf']) && isRecord(value['anyOf'][0]) ? value['anyOf'][0] : value;
      target['pattern'] = csvPattern(wire);
    }
    applyListPatterns(value);
  }
};

try {
  const document = Schema.toJsonSchemaDocument(PublicApiSchema, { onExcessProperty: 'error' });
  for (const [name, definition] of Object.entries(document.definitions)) {
    const wire = idPatterns[name.replace(/_\d+$/u, '')];
    if (wire !== undefined && isRecord(definition)) definition['pattern'] = wirePattern(wire);
  }
  applyListPatterns(document.definitions);
  applyListPatterns(document.schema);
  // Keep the existing Draft-07 envelope and $defs reference paths for downstream validators.
  const generatedSchema = await Prettier.format(
    JSON.stringify({
      $schema: 'http://json-schema.org/draft-07/schema#',
      $defs: document.definitions,
      ...document.schema
    }),
    {
      ...(await Prettier.resolveConfig(schemaPath)),
      filepath: schemaPath
    }
  );

  if (process.argv.includes('--check')) {
    const currentSchema = await readFile(schemaPath, 'utf-8').catch(() => '');
    if (currentSchema !== generatedSchema) {
      throw new Error('Public API schema is out of date. Run `npm run schema:update -w @salesforce/apex-node`.');
    }
  } else {
    await writeFile(schemaPath, generatedSchema, 'utf-8');
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
