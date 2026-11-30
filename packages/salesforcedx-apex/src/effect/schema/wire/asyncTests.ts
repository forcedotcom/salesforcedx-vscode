/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import {
  ApexClassId,
  ApexClassIdsSchema,
  ApexTestQueueItemId,
  ApexTestSuiteIdsSchema,
  SalesforceId,
  UserId
} from '../salesforceId.js';

const testLevelSchema = Schema.Literals(['RunLocalTests', 'RunAllTestsInOrg', 'RunSpecifiedTests']);
const testCategorySchema = Schema.Literals(['Apex', 'Flow']);
export const AsyncTestRunStatusSchema = Schema.Literals([
  'Holding',
  'Queued',
  'Preparing',
  'Processing',
  'Aborted',
  'Failed',
  'Completed',
  'Passed',
  'Skipped'
]);

/** Selected Tooling API ApexTestRunResult fields; nullable wire values decode to absence. */
export const AsyncTestRunSummarySchema = Schema.Struct({
  Status: AsyncTestRunStatusSchema,
  StartTime: Schema.String,
  TestTime: Schema.NullOr(Schema.Int).pipe(
    Schema.decodeTo(Schema.UndefinedOr(Schema.Int), {
      decode: SchemaGetter.transform(value => value ?? undefined),
      encode: SchemaGetter.transform(value => (value === undefined ? null : value))
    }),
    Schema.optional
  ),
  // Only selected when the query API version supports setup methods (61.0+).
  TestSetupTime: Schema.NullOr(Schema.Int).pipe(
    Schema.decodeTo(Schema.UndefinedOr(Schema.Int), {
      decode: SchemaGetter.transform(value => value ?? undefined),
      encode: SchemaGetter.transform(value => (value === undefined ? null : value))
    }),
    Schema.optional
  ),
  UserId: UserId.pipe(Schema.NullOr, Schema.optional)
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
    category: Schema.optional(testCategorySchema)
  }).pipe(Schema.Array, Schema.optional),
  maxFailedTests: Schema.optional(Schema.Number),
  skipCodeCoverage: Schema.optional(Schema.Boolean),
  category: testCategorySchema.pipe(Schema.Array, Schema.optional)
}).annotate({ identifier: 'AsyncTestOptions' });
export type AsyncTestOptions = typeof AsyncTestOptionsSchema.Type;

const nullableNumberWithDefaultZero = Schema.NullOr(Schema.Number).pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transform(value => (isNull(value) ? 0 : value)),
    encode: SchemaGetter.transform(value => value)
  }),
  Schema.withDecodingDefaultType(Effect.succeed(0))
);
const ApexTestRunSummarySchema = Schema.Struct({
  Status: AsyncTestRunStatusSchema,
  ClassesCompleted: nullableNumberWithDefaultZero,
  ClassesEnqueued: nullableNumberWithDefaultZero
}).annotate({ identifier: 'ApexTestRunSummary' });
export const summariesSchema = Schema.Struct({ records: Schema.Tuple([ApexTestRunSummarySchema]) });

const ApexTestQueueItemStatusSchema = Schema.Literals([
  'Holding',
  'Queued',
  'Preparing',
  'Processing',
  'Aborted',
  'Completed',
  'Failed'
]).annotate({ identifier: 'ApexTestQueueItemStatus' });

const queueRecordFields = {
  Id: ApexTestQueueItemId,
  Status: ApexTestQueueItemStatusSchema
};

const queueRecordSchema = Schema.Struct(queueRecordFields);
export const ApexTestQueueItemRecordSchema = Schema.Struct({
  ...queueRecordFields,
  ApexClassId: Schema.NullOr(ApexClassId),
  // ApexTestRunResult reference, not the AsyncApexJob run ID.
  TestRunResultId: SalesforceId.pipe(Schema.NullOr, Schema.optional)
}).annotate({ identifier: 'ApexTestQueueItemRecord' });

const queueRecordsSchema = Schema.Array(queueRecordSchema);
export const queueSchema = Schema.Union([
  Schema.Struct({ done: Schema.Literal(true), records: queueRecordsSchema }),
  Schema.Struct({ done: Schema.Literal(false), records: queueRecordsSchema, nextRecordsUrl: Schema.String })
]);

export const updateResultsSchema = Schema.Array(Schema.Struct({ success: Schema.Boolean }));
