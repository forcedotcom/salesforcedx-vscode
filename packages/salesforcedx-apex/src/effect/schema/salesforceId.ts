/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as WireId from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

// Shared wire schemas own ID length, prefix, and uppercase-suffix validation.
// Construct a branded ID from a plain string with Schema.decodeUnknownSync(ApexClassId)(value)
// or ApexClassId.make(value); both validate against the shared wire schema.
// Identifiers only name the generated JSON $defs; the generator injects patterns.
const localId = <S extends Schema.Schema<string>>(wire: S, identifier: string) => wire.annotate({ identifier });

/** A 15- or 18-character Salesforce record ID. */
export const SalesforceId = localId(WireId.SalesforceId, 'SalesforceId');
export type SalesforceId = typeof SalesforceId.Type;

/** Salesforce User record ID. */
export const UserId = localId(WireId.UserId, 'UserId');
export type UserId = typeof UserId.Type;

/** Salesforce Organization record ID. */
export const OrgId = localId(WireId.OrgId, 'OrganizationId');
export type OrgId = typeof OrgId.Type;

/** Salesforce ApexClass record ID. */
export const ApexClassId = localId(WireId.ApexClassId, 'ApexClassId');
export type ApexClassId = typeof ApexClassId.Type;

/** Salesforce ApexTrigger record ID. */
export const ApexTriggerId = localId(WireId.ApexTriggerId, 'ApexTriggerId');
export type ApexTriggerId = typeof ApexTriggerId.Type;

/** Salesforce IDs that can be traced by a Tooling API TraceFlag. */
export const TraceFlagEntityId = Schema.Union([UserId, ApexClassId, ApexTriggerId]).annotate({
  identifier: 'TraceFlagEntityId'
});
export type TraceFlagEntityId = typeof TraceFlagEntityId.Type;

/** Salesforce DebugLevel record ID. */
export const DebugLevelId = localId(WireId.DebugLevelId, 'DebugLevelId');
export type DebugLevelId = typeof DebugLevelId.Type;

/** Salesforce TraceFlag record ID. */
export const TraceFlagId = localId(WireId.TraceFlagId, 'TraceFlagId');
export type TraceFlagId = typeof TraceFlagId.Type;

/** Salesforce Tooling API ApexLog record ID. */
export const ApexLogId = localId(WireId.ApexLogId, 'ApexLogId');
export type ApexLogId = typeof ApexLogId.Type;

/** Salesforce Apex test run ID. */
export const TestRunId = localId(WireId.AsyncApexJobId, 'AsyncApexJobId');
export type TestRunId = typeof TestRunId.Type;

/** Salesforce ApexTestSuite record ID. */
export const ApexTestSuiteId = localId(WireId.ApexTestSuiteId, 'ApexTestSuiteId');
export type ApexTestSuiteId = typeof ApexTestSuiteId.Type;

/** Salesforce Apex test result ID. */
export const ApexTestResultId = localId(WireId.ApexTestResultId, 'ApexTestResultId');
export type ApexTestResultId = typeof ApexTestResultId.Type;

/** Salesforce Flow test result ID. */
export const FlowTestResultId = localId(WireId.FlowTestResultId, 'FlowTestResultId');
export type FlowTestResultId = typeof FlowTestResultId.Type;

/** Salesforce Apex test queue item ID. */
export const ApexTestQueueItemId = localId(WireId.ApexTestQueueItemId, 'ApexTestQueueItemId');
export type ApexTestQueueItemId = typeof ApexTestQueueItemId.Type;

// Element schemas validate each ID on decode and encode.
export const ApexClassIdsSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(ApexClassId), {
    decode: SchemaGetter.transform(value => value.split(',')),
    encode: SchemaGetter.transform(values => values.join(','))
  })
).annotate({ description: 'a comma-separated list of 15- or 18-character ApexClass IDs' });
export const ApexTestSuiteIdsSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(ApexTestSuiteId), {
    decode: SchemaGetter.transform(value => value.split(',')),
    encode: SchemaGetter.transform(values => values.join(','))
  })
).annotate({ description: 'a comma-separated list of 15- or 18-character ApexTestSuite IDs' });
