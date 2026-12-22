/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as WireId from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

// Branded ID schemas live in @salesforce/effect-schemas/ids; construct them from
// plain strings with Schema.decodeUnknownSync(ApexClassId)(value) or ApexClassId.make(value).

/** Salesforce IDs that can be traced by a Tooling API TraceFlag. */
export const TraceFlagEntityId = Schema.Union([WireId.UserId, WireId.ApexClassId, WireId.ApexTriggerId]).annotate({
  identifier: 'TraceFlagEntityId'
});
export type TraceFlagEntityId = typeof TraceFlagEntityId.Type;

// Element schemas validate each ID on decode and encode.
export const ApexClassIdsSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(WireId.ApexClassId), {
    decode: SchemaGetter.transform(value => value.split(',')),
    encode: SchemaGetter.transform(values => values.join(','))
  })
).annotate({ description: 'a comma-separated list of 15- or 18-character ApexClass IDs' });
export const ApexTestSuiteIdsSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(WireId.ApexTestSuiteId), {
    decode: SchemaGetter.transform(value => value.split(',')),
    encode: SchemaGetter.transform(values => values.join(','))
  })
).annotate({ description: 'a comma-separated list of 15- or 18-character ApexTestSuite IDs' });
