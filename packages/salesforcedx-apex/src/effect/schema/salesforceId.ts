/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as WireId from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { messages } from '../../i18n/i18n.js';

// Shared wire schemas own ID length, prefix, and uppercase-suffix validation.
// Local string schemas delegate to them; local brands add the @salesforcedx-apex brand.
// Construct a branded ID from a plain string with Schema.decodeUnknownSync(ApexClassId)(value)
// or ApexClassId.make(value); both validate against the shared wire schema.
const wirePattern = (wire: Schema.Schema<string>): string => {
  const sources: string[] = [];
  for (const check of wire.ast.checks ?? []) {
    const filters = 'checks' in check ? check.checks : [check];
    for (const filter of filters) {
      const payload = filter.annotations?.representation?.payload;
      if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
        const source = Object.entries(payload).find(([key]) => key === 'source')?.[1];
        if (typeof source === 'string') sources.push(source);
      }
    }
  }
  const pattern = sources.at(-1);
  if (pattern === undefined) throw new Error('Shared Salesforce ID schema has no pattern annotation');
  return pattern;
};
const idString = (wire: Schema.Schema<string>, message: string, identifier: string) =>
  Schema.String.check(
    Schema.makeFilter(value => (Schema.is(wire)(value) ? undefined : message), {
      toJsonSchema: () => ({ pattern: wirePattern(wire) })
    })
  ).annotate({ identifier });

const SalesforceIdString = idString(
  WireId.SalesforceId,
  'ID must contain 15 or 18 alphanumeric characters',
  'SalesforceId'
);

/** A 15- or 18-character Salesforce record ID. */
export const SalesforceId = SalesforceIdString.pipe(Schema.brand('@salesforcedx-apex/SalesforceId'));
export type SalesforceId = typeof SalesforceId.Type;

/** Salesforce User record ID. */
const UserIdString = idString(
  WireId.UserId,
  'User ID must contain 15 or 18 alphanumeric characters and start with 005',
  'UserId'
);
export const UserId = UserIdString.pipe(Schema.brand('@salesforcedx-apex/UserId'));
export type UserId = typeof UserId.Type;

/** Salesforce Organization record ID. */
const OrgIdString = idString(
  WireId.OrgId,
  'Organization ID must contain 15 or 18 alphanumeric characters and start with 00D',
  'OrganizationId'
);
export const OrgId = OrgIdString.pipe(Schema.brand('@salesforcedx-apex/OrgId'));
export type OrgId = typeof OrgId.Type;

/** Salesforce ApexClass record ID. */
const ApexClassIdString = idString(
  WireId.ApexClassId,
  'ApexClass ID must contain 15 or 18 alphanumeric characters and start with 01p',
  'ApexClassId'
);
export const ApexClassId = ApexClassIdString.pipe(Schema.brand('@salesforcedx-apex/ApexClassId'));
export type ApexClassId = typeof ApexClassId.Type;

/** Salesforce ApexTrigger record ID. */
const ApexTriggerIdString = idString(
  WireId.ApexTriggerId,
  'ApexTrigger ID must contain 15 or 18 alphanumeric characters and start with 01q',
  'ApexTriggerId'
);
export const ApexTriggerId = ApexTriggerIdString.pipe(Schema.brand('@salesforcedx-apex/ApexTriggerId'));
export type ApexTriggerId = typeof ApexTriggerId.Type;

/** Salesforce IDs that can be traced by a Tooling API TraceFlag. */
export const TraceFlagEntityId = Schema.Union([UserId, ApexClassId, ApexTriggerId]).annotate({
  identifier: 'TraceFlagEntityId'
});
export type TraceFlagEntityId = typeof TraceFlagEntityId.Type;

/** Salesforce DebugLevel record ID. */
export const DebugLevelId = idString(
  WireId.DebugLevelId,
  'ID must contain 15 or 18 alphanumeric characters',
  'DebugLevelId'
).pipe(Schema.brand('@salesforcedx-apex/DebugLevelId'));
export type DebugLevelId = typeof DebugLevelId.Type;

/** Salesforce TraceFlag record ID. */
export const TraceFlagId = idString(
  WireId.TraceFlagId,
  'ID must contain 15 or 18 alphanumeric characters',
  'TraceFlagId'
).pipe(Schema.brand('@salesforcedx-apex/TraceFlagId'));
export type TraceFlagId = typeof TraceFlagId.Type;

/** Salesforce Tooling API ApexLog record ID. */
const ApexLogIdString = idString(
  WireId.ApexLogId,
  'ApexLog ID must contain 15 or 18 alphanumeric characters and start with 07L',
  'ApexLogId'
);
export const ApexLogId = ApexLogIdString.pipe(Schema.brand('@salesforcedx-apex/ApexLogId'));
export type ApexLogId = typeof ApexLogId.Type;

/** Salesforce Apex test run ID. */
const TestRunIdString = Schema.String.check(
  Schema.makeFilter(
    value =>
      Schema.is(WireId.AsyncApexJobId)(value) ? undefined : messages.invalidTestRunIdErr.replace('%s', () => value),
    { identifier: 'AsyncApexJobId', toJsonSchema: () => ({ pattern: wirePattern(WireId.AsyncApexJobId) }) }
  )
).annotate({ identifier: 'AsyncApexJobId' });
export const TestRunId = TestRunIdString.pipe(Schema.brand('@salesforcedx-apex/TestRunId'));
export type TestRunId = typeof TestRunId.Type;

/** Salesforce ApexTestSuite record ID. */
const ApexTestSuiteIdString = idString(
  WireId.ApexTestSuiteId,
  'ApexTestSuite ID must contain 15 or 18 alphanumeric characters and start with 05F',
  'ApexTestSuiteId'
);
export const ApexTestSuiteId = ApexTestSuiteIdString.pipe(Schema.brand('@salesforcedx-apex/ApexTestSuiteId'));
export type ApexTestSuiteId = typeof ApexTestSuiteId.Type;

/** Salesforce Apex test result ID. */
const ApexTestResultIdString = idString(
  WireId.ApexTestResultId,
  'ApexTestResult ID must contain 15 or 18 alphanumeric characters and start with 07M',
  'ApexTestResultId'
);
export const ApexTestResultId = ApexTestResultIdString.pipe(Schema.brand('@salesforcedx-apex/ApexTestResultId'));
export type ApexTestResultId = typeof ApexTestResultId.Type;

/** Salesforce Flow test result ID. */
const FlowTestResultIdString = idString(
  WireId.FlowTestResultId,
  'FlowTestResult ID must contain 15 or 18 alphanumeric characters and start with 2hU',
  'FlowTestResultId'
);
export const FlowTestResultId = FlowTestResultIdString.pipe(Schema.brand('@salesforcedx-apex/FlowTestResultId'));
export type FlowTestResultId = typeof FlowTestResultId.Type;

/** Salesforce Apex test queue item ID. */
const ApexTestQueueItemIdString = idString(
  WireId.ApexTestQueueItemId,
  'ApexTestQueueItem ID must contain 15 or 18 alphanumeric characters and start with 709',
  'ApexTestQueueItemId'
);
export const ApexTestQueueItemId = ApexTestQueueItemIdString.pipe(
  Schema.brand('@salesforcedx-apex/ApexTestQueueItemId')
);
export type ApexTestQueueItemId = typeof ApexTestQueueItemId.Type;

const csvPattern = (wire: Schema.Schema<string>): string => {
  const inner = wirePattern(wire).replace(/^\^/, '').replace(/\$$/, '');
  return `^${inner}(?:,${inner})*$`;
};
const idListString = (isId: (value: string) => boolean, message: string, pattern: string) =>
  Schema.String.check(
    Schema.makeFilter(value => (value.split(',').every(isId) ? undefined : message), {
      toJsonSchema: () => ({ pattern })
    })
  );

// Element schemas validate each ID; the check only adds the comma-list JSON pattern.
export const ApexClassIdsSchema = idListString(
  (value: string) => Schema.is(ApexClassId)(value),
  'Invalid comma-separated ApexClass ID list',
  csvPattern(WireId.ApexClassId)
)
  .pipe(
    Schema.decodeTo(Schema.Array(ApexClassId), {
      decode: SchemaGetter.transform(value => value.split(',')),
      encode: SchemaGetter.transform(values => values.join(','))
    })
  )
  .annotate({ description: 'a comma-separated list of 15- or 18-character ApexClass IDs' });
export const ApexTestSuiteIdsSchema = idListString(
  (value: string) => Schema.is(ApexTestSuiteId)(value),
  'Invalid comma-separated ApexTestSuite ID list',
  csvPattern(WireId.ApexTestSuiteId)
)
  .pipe(
    Schema.decodeTo(Schema.Array(ApexTestSuiteId), {
      decode: SchemaGetter.transform(value => value.split(',')),
      encode: SchemaGetter.transform(values => values.join(','))
    })
  )
  .annotate({ description: 'a comma-separated list of 15- or 18-character ApexTestSuite IDs' });
