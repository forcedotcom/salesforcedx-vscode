/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ToolingQueryEnvelope } from '@salesforce/effect-schemas/api/query';
import { ApexClassId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import {
  ApexClassOrTriggerIdSchema,
  CoverageLineCountSchema,
  CoverageLinesSchema,
  CoveragePercentSchema
} from '../coverage.js';

const ApexClassOrTriggerSchema = Schema.Struct({
  Id: ApexClassOrTriggerIdSchema,
  Name: Schema.String
});

export const ApexCodeCoverageRecordSchema = Schema.Struct({
  ApexClassOrTrigger: ApexClassOrTriggerSchema,
  ApexTestClassId: ApexClassId,
  TestMethodName: Schema.String,
  NumLinesCovered: CoverageLineCountSchema,
  NumLinesUncovered: CoverageLineCountSchema,
  // The shared coverage detail accepts arbitrary numbers; line numbers must be positive integers.
  Coverage: Schema.optional(CoverageLinesSchema)
}).annotate({ identifier: 'ApexCodeCoverageRecord' });
export type ApexCodeCoverageRecord = typeof ApexCodeCoverageRecordSchema.Type;

// Public coverage results are legacy projections. Raw pages use QueryEnvelope with the row schemas in this file.
export const ApexCodeCoverageSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Finite,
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

export const ApexCodeCoverageAggregateSchema = ToolingQueryEnvelope(ApexCodeCoverageAggregateRecordSchema)
  .mapFields(fields => ({
    done: fields.done,
    totalSize: fields.totalSize,
    records: fields.records.pipe(Schema.mutable)
  }))
  .annotate({ identifier: 'ApexCodeCoverageAggregate' });

export const ApexCodeCoveragePageSchema = Schema.Union([ApexCodeCoverageSchema, ApexCodeCoverageAggregateSchema]);
export type ApexCodeCoverageAggregate = typeof ApexCodeCoverageAggregateSchema.Type;

export const ApexOrgWideCoverageSchema = Schema.Struct({
  done: Schema.Boolean,
  totalSize: Schema.Finite,
  records: Schema.Struct({ PercentCovered: Schema.String }).pipe(Schema.Array, Schema.mutable)
}).annotate({ identifier: 'ApexOrgWideCoverage' });
export type ApexOrgWideCoverage = typeof ApexOrgWideCoverageSchema.Type;

export const ApexOrgWideCoverageQueryRecordSchema = Schema.Struct({
  PercentCovered: CoveragePercentSchema
}).annotate({ identifier: 'ApexOrgWideCoverageRecord' });
