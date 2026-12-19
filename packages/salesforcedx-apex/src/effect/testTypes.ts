/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexTestResult, ApexTestResultOutcome, FlowTestResultResult } from '@salesforce/effect-schemas/api/apexRest';
import {
  ApexClassId,
  ApexLogId,
  ApexTestQueueItemId,
  ApexTestResultId,
  FlowTestResultId,
  OrgId,
  AsyncApexJobId,
  UserId
} from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import { CodeCoverageResultSchema, PerClassCoverageSchema } from './coverageSchemas.js';
import { ApexDiagnosticSchema } from './diagnostics.js';
import { PerTestFlowCoverageSchema } from './schema/flowCoverage.js';
import { optionalToolingField } from './schema/toolingFields.js';

/** Specifies which Apex tests run. */
export const TestLevelSchema = Schema.Literals([
  'NoTestRun',
  'RunSpecifiedTests',
  'RunLocalTests',
  'RunAllTestsInOrg',
  'RunRelevantTests'
]).annotate({ identifier: 'TestLevel' });

/** Test implementation category. */
export const TestCategorySchema = Schema.Literals(['Apex', 'Flow']);

const ResultFormatSchema = Schema.Literals(['junit', 'tap', 'json', 'human', 'markdown', 'text']).annotate({
  identifier: 'ResultFormat'
});

export const ResultFormatsSchema = ResultFormatSchema.pipe(
  Schema.Array,
  Schema.UndefinedOr,
  Schema.annotate({ identifier: 'ResultFormats' })
);

const ResultFileFormatSchema = Schema.Literals(['junit', 'tap', 'json', 'markdown', 'text']).pipe(
  Schema.annotate({ identifier: 'ResultFileFormat' })
);
export type ResultFileFormat = Schema.Schema.Type<typeof ResultFileFormatSchema>;
export const ResultFileFormatsSchema = Schema.Array(ResultFileFormatSchema).pipe(
  Schema.annotate({ identifier: 'ResultFileFormats' })
);

export const ApexTestOutcomeSchema = ApexTestResultOutcome.annotate({ identifier: 'ApexTestOutcome' });

export const ApexTestRunResultStatusSchema = Schema.Literals([
  'Queued',
  'Processing',
  'Aborted',
  'Passed',
  'Failed',
  'Completed',
  'Skipped'
]).pipe(Schema.annotate({ identifier: 'ApexTestRunResultStatus' }));

export const ApexTestResultDataSchema = Schema.Struct({
  /** Salesforce Apex or Flow test result ID; absent for synchronous results. */
  id: Schema.optional(Schema.Union([ApexTestResultId, FlowTestResultId])),
  /** Queue item for async tests; absent for synchronous results. */
  queueItemId: Schema.optional(ApexTestQueueItemId),
  /** The Apex stack trace if the test failed; otherwise, null. */
  stackTrace: Schema.NonEmptyString.pipe(Schema.NullOr, Schema.optional),
  /** The exception error message if a test failure occurs; otherwise, null. */
  message: Schema.NonEmptyString.pipe(Schema.NullOr, Schema.optional),
  /** AsyncApexJob for async Apex runs; absent for synchronous and Flow tests. */
  asyncApexJobId: Schema.optional(AsyncApexJobId),
  /** The name of the test method. */
  methodName: Schema.optional(Schema.String),
  /** The result of the test. */
  outcome: ApexTestOutcomeSchema,
  /** Apex log ID, or null when debug logging is disabled; absent for Flow tests. */
  apexLogId: ApexLogId.pipe(Schema.NullOr, Schema.optional),
  apexClass: Schema.Struct({
    /** Apex class ID; absent for Flow tests. */
    id: Schema.optional(ApexClassId),
    /** Name of the class (up to 255 characters). */
    name: Schema.String,
    /** The namespace prefix associated with this ApexClass; null for the default namespace. */
    namespacePrefix: Schema.NonEmptyString.pipe(Schema.NullOr, Schema.optional),
    /** The full name of the associated ApexClass. */
    fullName: Schema.String
  }),
  /** The time it took the test method to run, in seconds. */
  runTime: Schema.Finite,
  /** The start time of the test method. */
  testTimestamp: Schema.optional(Schema.NonEmptyString),
  /** The full name of the associated ApexClass method. */
  fullName: Schema.String,
  /** The associated ApexCodeCoverage object. */
  perClassCoverage: Schema.Array(PerClassCoverageSchema).pipe(Schema.mutable, Schema.optional),
  diagnostic: Schema.optional(ApexDiagnosticSchema),
  /** The category of the test (Apex or Flow). */
  category: Schema.optional(TestCategorySchema),
  flowCoverage: Schema.optional(PerTestFlowCoverageSchema)
}).annotate({ identifier: 'ApexTestResultData' });

export const ApexTestResultDataRawSchema = Schema.Struct({
  ...ApexTestResultDataSchema.fields,
  /** Indicates if the results are for a test setup method. The default is false. */
  isTestSetup: Schema.optional(Schema.Boolean)
}).annotate({ identifier: 'ApexTestResultDataRaw' });

export const ApexTestSetupDataSchema = Schema.Struct({
  id: Schema.optional(Schema.Union([ApexTestResultId, FlowTestResultId])),
  stackTrace: Schema.optional(Schema.NonEmptyString),
  message: Schema.optional(Schema.NonEmptyString),
  asyncApexJobId: Schema.optional(AsyncApexJobId),
  methodName: Schema.String,
  apexLogId: Schema.optional(ApexLogId),
  apexClass: Schema.Struct({
    id: Schema.optional(ApexClassId),
    name: Schema.String,
    namespacePrefix: Schema.optional(Schema.NonEmptyString),
    fullName: Schema.String
  }),
  testSetupTime: Schema.Finite,
  testTimestamp: Schema.optional(Schema.NonEmptyString),
  fullName: Schema.String,
  diagnostic: Schema.optional(ApexDiagnosticSchema)
}).annotate({ identifier: 'ApexTestSetupData' });

export const TestResultSummarySchema = Schema.Struct({
  failRate: Schema.String,
  testsRan: Schema.Finite,
  orgId: OrgId,
  outcome: ApexTestRunResultStatusSchema,
  passing: Schema.Finite,
  failing: Schema.Finite,
  skipped: Schema.Finite,
  passRate: Schema.String,
  skipRate: Schema.String,
  testStartTime: Schema.String,
  testExecutionTimeInMs: Schema.Finite,
  testTotalTimeInMs: Schema.Finite,
  testSetupTimeInMs: Schema.optional(Schema.Finite),
  commandTimeInMs: Schema.Finite,
  hostname: Schema.String,
  username: Schema.optional(Schema.NonEmptyString),
  /** Absent for synchronous test results. */
  testRunId: Schema.optional(AsyncApexJobId),
  userId: Schema.optional(UserId),
  testRunCoverage: Schema.optional(Schema.String),
  flowTestRunCoverage: Schema.optional(Schema.String),
  orgWideCoverage: Schema.optional(Schema.String),
  totalLines: Schema.optional(Schema.Finite),
  coveredLines: Schema.optional(Schema.Finite)
});

/** Formatted Apex test results written by the test service. */
export const TestResultSchema = Schema.Struct({
  summary: TestResultSummarySchema,
  tests: Schema.Array(ApexTestResultDataSchema).pipe(Schema.mutable),
  setup: Schema.Array(ApexTestSetupDataSchema).pipe(Schema.mutable, Schema.optional),
  codecoverage: Schema.Array(CodeCoverageResultSchema).pipe(Schema.mutable, Schema.optional)
}).annotate({ identifier: 'TestResult' });

export const TestResultRawSchema = Schema.Struct({
  summary: TestResultSummarySchema,
  tests: Schema.Array(ApexTestResultDataRawSchema).pipe(Schema.mutable),
  codecoverage: Schema.Array(CodeCoverageResultSchema).pipe(Schema.mutable, Schema.optional)
}).annotate({ identifier: 'TestResultRaw' });

export const FlowTestResultRecordSchema = Schema.Struct({
  Id: FlowTestResultId,
  // This projection is queried with ApexTestQueueItemId IN (...), excluding null references.
  ApexTestQueueItemId,
  Result: optionalToolingField(FlowTestResultResult),
  FlowTest: Schema.Struct({ DeveloperName: Schema.String }),
  FlowDefinition: Schema.Struct({
    DeveloperName: Schema.String,
    NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
  }),
  TestStartDateTime: optionalToolingField(Schema.String),
  TestEndDateTime: optionalToolingField(Schema.String)
}).annotate({ identifier: 'FlowTestResultRecord' });

export const ApexTestResultQueryRecordSchema = Schema.Struct({
  Id: ApexTestResultId,
  QueueItemId: ApexTestQueueItemId,
  StackTrace: Schema.optional(ApexTestResult.fields.StackTrace),
  Message: Schema.optional(ApexTestResult.fields.Message),
  RunTime: Schema.NullOr(Schema.Int).annotate({ description: 'Test method execution time in milliseconds.' }),
  TestTimestamp: Schema.optional(Schema.String),
  AsyncApexJobId: optionalToolingField(AsyncApexJobId),
  MethodName: optionalToolingField(Schema.String),
  Outcome: ApexTestResult.fields.Outcome,
  ApexLogId: Schema.NullOr(ApexLogId),
  IsTestSetup: ApexTestResult.fields.IsTestSetup,
  ApexClass: Schema.Struct({
    Id: Schema.optional(ApexClassId),
    Name: Schema.String,
    NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
  })
}).annotate({ identifier: 'ApexTestResultQueryRecord' });
