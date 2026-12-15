/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexClassId, ApexLogId, ApexTestResultId } from '@salesforce/effect-schemas/ids';
import * as Effect from 'effect/Effect';
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

const nullableNumberWithDefaultZero = Schema.NullOr(Schema.Finite).pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transform(value => (isNull(value) ? 0 : value)),
    encode: SchemaGetter.transform(value => value)
  }),
  Schema.withDecodingDefaultType(Effect.succeed(0))
);

// Apex sync entries carry the class ID; flow sync entries carry the ApexTestResult ID (Tooling docs).
const syncTestId = Schema.Union([ApexClassId, ApexTestResultId]);

const SyncTestSuccessSchema = Schema.Struct({
  id: syncTestId,
  methodName: Schema.String,
  name: Schema.String,
  namespace: Schema.NullOr(Schema.String),
  seeAllData: Schema.Boolean,
  time: nullableNumberWithDefaultZero
});
const OptionalFailureTextSchema = Schema.NullOr(Schema.String).pipe(
  Schema.decodeTo(Schema.UndefinedOr(Schema.String), {
    decode: SchemaGetter.transform(value => (isNull(value) ? undefined : value)),
    encode: SchemaGetter.transform(value => value ?? null)
  })
);
const SyncTestFailureSchema = Schema.Struct({
  ...SyncTestSuccessSchema.fields,
  message: Schema.optional(OptionalFailureTextSchema),
  stackTrace: Schema.optional(OptionalFailureTextSchema),
  type: Schema.String
});

/** Known fields from the Tooling runTestsSynchronous response. */
export const SyncTestResultSchema = Schema.Struct({
  apexLogId: Schema.NullOr(ApexLogId),
  failures: Schema.Array(SyncTestFailureSchema),
  numFailures: Schema.Finite,
  numTestsRun: Schema.Finite,
  successes: Schema.Array(SyncTestSuccessSchema),
  totalTime: nullableNumberWithDefaultZero
}).annotate({ identifier: 'SyncTestResult' });
