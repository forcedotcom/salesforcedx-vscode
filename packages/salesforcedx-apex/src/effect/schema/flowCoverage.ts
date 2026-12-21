/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FlowElementTestCoverage, FlowTestCoverage } from '@salesforce/effect-schemas/api/toolingRest';
import * as Schema from 'effect/Schema';

const CoveredFlowElementSchema = Schema.Struct({
  elementName: Schema.String,
  elementType: Schema.optionalKey(Schema.String),
  path: FlowElementTestCoverage.fields.Path
});
export type CoveredFlowElement = typeof CoveredFlowElementSchema.Type;

export const PerTestFlowCoverageSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('available'),
    flowVersionId: FlowTestCoverage.fields.FlowVersionId,
    flowVersionNumber: Schema.optionalKey(Schema.Finite),
    numElementsCovered: Schema.Finite,
    numElementsNotCovered: Schema.Finite,
    percentage: Schema.String,
    isStale: Schema.Literal(false),
    coveredElements: Schema.Array(CoveredFlowElementSchema).pipe(Schema.mutable)
  }),
  Schema.Struct({ status: Schema.Literal('unavailable'), unavailableReason: Schema.String })
]).annotate({ identifier: 'PerTestFlowCoverage' });
export type PerTestFlowCoverage = typeof PerTestFlowCoverageSchema.Encoded;
