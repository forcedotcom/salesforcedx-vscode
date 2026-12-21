/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexTestQueueItem, ApexTestRunResult, ApexTestRunResultStatus } from '@salesforce/effect-schemas/api/apexRest';
import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import { ApexClassId, ApexTestQueueItemId, SalesforceId, UserId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import { ApexTestRunResultStatusSchema, TestCategorySchema } from '../../testTypes.js';
import { ApexClassIdsSchema, ApexTestSuiteIdsSchema } from '../salesforceId.js';
import { NullableNumberWithDefaultZero, optionalToolingField } from '../toolingFields.js';

const testLevelSchema = Schema.Literals(['RunLocalTests', 'RunAllTestsInOrg', 'RunSpecifiedTests']);
export const AsyncTestRunStatusSchema = ApexTestRunResultStatus;

/** Selected Tooling API ApexTestRunResult fields; nullable wire values decode to absence. */
export const AsyncTestRunSummarySchema = Schema.Struct({
  Status: AsyncTestRunStatusSchema,
  StartTime: Schema.String,
  TestTime: optionalToolingField(Schema.Int),
  // Only selected when the query API version supports setup methods (61.0+).
  TestSetupTime: optionalToolingField(Schema.Int),
  UserId: optionalToolingField(UserId)
}).annotate({ identifier: 'AsyncTestRunSummary' });

/** Asynchronous request options; decoded ID lists are encoded as comma-separated strings for the API. */
export const AsyncTestOptionsSchema = Schema.Struct({
  testLevel: testLevelSchema,
  classNames: Schema.optional(Schema.String),
  classids: Schema.optional(ApexClassIdsSchema),
  suiteNames: Schema.optional(Schema.String),
  suiteids: Schema.optional(ApexTestSuiteIdsSchema),
  tests: Schema.Struct({
    className: Schema.optional(Schema.String),
    classId: Schema.optional(ApexClassId),
    testMethods: Schema.String.pipe(Schema.Array, Schema.optional),
    namespace: Schema.optional(Schema.String),
    category: Schema.optional(TestCategorySchema)
  }).pipe(Schema.Array, Schema.optional),
  maxFailedTests: Schema.optional(Schema.Finite),
  skipCodeCoverage: Schema.optional(Schema.Boolean),
  category: TestCategorySchema.pipe(Schema.Array, Schema.optional)
}).annotate({ identifier: 'AsyncTestOptions' });
export type AsyncTestOptions = typeof AsyncTestOptionsSchema.Type;

export const AsyncTestIdListsSchema = Schema.Struct({
  classids: AsyncTestOptionsSchema.fields.classids,
  suiteids: AsyncTestOptionsSchema.fields.suiteids
});

// The Promise API exposes the selected fields, including nulls and omitted fields from Tooling.
export const TestRunSummaryRecordSchema = Schema.Struct({
  Status: ApexTestRunResultStatusSchema,
  AsyncApexJobId: Schema.optional(ApexTestRunResult.fields.AsyncApexJobId),
  ClassesCompleted: Schema.optional(ApexTestRunResult.fields.ClassesCompleted),
  ClassesEnqueued: Schema.optional(ApexTestRunResult.fields.ClassesEnqueued),
  MethodsEnqueued: Schema.optional(ApexTestRunResult.fields.MethodsEnqueued),
  StartTime: Schema.optional(ApexTestRunResult.fields.StartTime),
  EndTime: Schema.optional(ApexTestRunResult.fields.EndTime),
  TestTime: Schema.optional(ApexTestRunResult.fields.TestTime),
  TestSetupTime: Schema.optional(ApexTestRunResult.fields.TestSetupTime),
  UserId: UserId.pipe(Schema.NullOr, Schema.optional)
});

const ApexTestRunSummarySchema = Schema.Struct({
  Status: AsyncTestRunStatusSchema,
  ClassesCompleted: NullableNumberWithDefaultZero,
  ClassesEnqueued: Schema.Int
}).annotate({ identifier: 'ApexTestRunSummary' });
// Progress polling projects a single run summary from the response.
const singleSummary = Schema.Tuple([ApexTestRunSummarySchema]);
export const summariesSchema = QueryEnvelope(ApexTestRunSummarySchema).mapMembers(([terminal, continuing]) => [
  terminal.mapFields(fields => ({ ...fields, records: singleSummary })),
  continuing.mapFields(fields => ({ ...fields, records: singleSummary }))
]);

export const QueueStatusRecordSchema = Schema.Struct({
  Id: ApexTestQueueItemId,
  Status: ApexTestQueueItem.fields.Status
});

export const ApexTestQueueItemRecordSchema = Schema.Struct({
  ...QueueStatusRecordSchema.fields,
  ApexClassId: Schema.NullOr(ApexClassId),
  // ApexTestRunResult reference, not the AsyncApexJob run ID.
  TestRunResultId: optionalToolingField(SalesforceId)
}).annotate({ identifier: 'ApexTestQueueItemRecord' });

export const updateResultsSchema = Schema.Array(Schema.Struct({ success: Schema.Boolean }));
