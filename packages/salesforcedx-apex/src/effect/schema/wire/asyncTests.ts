/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexTestQueueItem, ApexTestRunResult, ApexTestRunResultStatus } from '@salesforce/effect-schemas/api/apexRest';
import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import { ApexClassId, ApexTestQueueItemId, SalesforceId, UserId } from '@salesforce/effect-schemas/ids';
import * as Effect from 'effect/Effect';
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import * as Struct from 'effect/Struct';
import { TestCategorySchema } from '../../testTypes.js';
import { ApexClassIdsSchema, ApexTestSuiteIdsSchema } from '../salesforceId.js';
import { optionalToolingField } from '../toolingFields.js';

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

const ApexTestRunSummarySchema = Schema.Struct({
  Status: AsyncTestRunStatusSchema,
  ClassesCompleted: ApexTestRunResult.fields.ClassesCompleted.pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.transform(value => (isNull(value) ? 0 : value)),
      encode: SchemaGetter.transform(value => value)
    }),
    Schema.withDecodingDefaultType(Effect.succeed(0))
  ),
  ClassesEnqueued: Schema.Int
}).annotate({ identifier: 'ApexTestRunSummary' });
// Progress polling projects a single run summary from the response.
export const summariesSchema = Schema.Struct({ records: Schema.Tuple([ApexTestRunSummarySchema]) });

const queueRecordSchema = Schema.Struct({
  Id: ApexTestQueueItemId,
  Status: ApexTestQueueItem.fields.Status
});

export const ApexTestQueueItemRecordSchema = Schema.Struct({
  ...queueRecordSchema.fields,
  ApexClassId: Schema.NullOr(ApexClassId),
  // ApexTestRunResult reference, not the AsyncApexJob run ID.
  TestRunResultId: optionalToolingField(SalesforceId)
}).annotate({ identifier: 'ApexTestQueueItemRecord' });

// Cancellation needs the rows and cursor; it does not use the reported total.
export const queueSchema = QueryEnvelope(queueRecordSchema).mapMembers(([terminal, continuing]) => [
  terminal.mapFields(Struct.omit(['totalSize'])),
  continuing.mapFields(Struct.omit(['totalSize']))
]);

export const updateResultsSchema = Schema.Array(Schema.Struct({ success: Schema.Boolean }));
