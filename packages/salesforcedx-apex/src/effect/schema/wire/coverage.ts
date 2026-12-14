/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexCodeCoverage as WireApexCodeCoverage } from '@salesforce/effect-schemas/api/apexRest';
import { ApexClassId, ApexTriggerId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import {
  ApexClassOrTriggerIdSchema,
  CoverageLineCountSchema,
  CoverageLinesSchema,
  CoveragePercentSchema
} from '../coverage.js';
import { ApexClassIdString } from '../salesforceId.js';

const ApexClassOrTriggerSchema = Schema.Struct({
  Id: Schema.Union([ApexClassId, ApexTriggerId]).pipe(Schema.decodeTo(ApexClassOrTriggerIdSchema)),
  Name: Schema.String
});

export const ApexCodeCoverageRecordSchema = Schema.Struct({
  ApexClassOrTrigger: ApexClassOrTriggerSchema,
  ApexTestClassId: ApexClassId.pipe(Schema.decodeTo(ApexClassIdString)),
  TestMethodName: WireApexCodeCoverage.fields.TestMethodName,
  NumLinesCovered: CoverageLineCountSchema,
  NumLinesUncovered: CoverageLineCountSchema,
  // The shared coverage detail accepts arbitrary numbers; line numbers must be positive integers.
  Coverage: Schema.optional(CoverageLinesSchema)
}).annotate({ identifier: 'ApexCodeCoverageRecord' });
export type ApexCodeCoverageRecord = typeof ApexCodeCoverageRecordSchema.Type;

export const ApexCodeCoverageSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Number,
  records: Schema.Array(ApexCodeCoverageRecordSchema).pipe(Schema.mutable)
}).annotate({ identifier: 'ApexCodeCoverage' });
export type ApexCodeCoverage = typeof ApexCodeCoverageSchema.Type;

export const ApexCodeCoverageAggregateRecordSchema = Schema.Struct({
  ApexClassOrTrigger: ApexClassOrTriggerSchema,
  NumLinesCovered: CoverageLineCountSchema,
  NumLinesUncovered: CoverageLineCountSchema,
  Coverage: CoverageLinesSchema
}).annotate({ identifier: 'ApexCodeCoverageAggregateRecord' });
export type ApexCodeCoverageAggregateRecord = typeof ApexCodeCoverageAggregateRecordSchema.Type;

export const ApexCodeCoverageAggregateSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Number,
  records: Schema.Array(ApexCodeCoverageAggregateRecordSchema).pipe(Schema.mutable)
}).annotate({ identifier: 'ApexCodeCoverageAggregate' });
export type ApexCodeCoverageAggregate = typeof ApexCodeCoverageAggregateSchema.Type;

export const ApexOrgWideCoverageSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Number,
  records: Schema.Struct({ PercentCovered: Schema.String }).pipe(Schema.Array, Schema.mutable)
}).annotate({ identifier: 'ApexOrgWideCoverage' });
export type ApexOrgWideCoverage = typeof ApexOrgWideCoverageSchema.Type;

export const ApexOrgWideCoverageQueryRecordSchema = Schema.Struct({
  PercentCovered: CoveragePercentSchema
}).annotate({ identifier: 'ApexOrgWideCoverageRecord' });
