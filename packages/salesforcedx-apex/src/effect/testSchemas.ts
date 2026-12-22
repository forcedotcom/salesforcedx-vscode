/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SyncTestResultId } from '@salesforce/effect-schemas/api/apexRest';
import { ApexLogId } from '@salesforce/effect-schemas/ids';
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

import { NullableNumberWithDefaultZero } from './schema/toolingFields.js';

const SyncTestSuccessSchema = Schema.Struct({
  id: SyncTestResultId,
  methodName: Schema.String,
  name: Schema.String,
  namespace: Schema.NullOr(Schema.String),
  seeAllData: Schema.Boolean,
  time: NullableNumberWithDefaultZero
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
  totalTime: NullableNumberWithDefaultZero
}).annotate({ identifier: 'SyncTestResult' });
