/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  DebugLevel,
  DebugLevel$63_68,
  DebugLevelLanguage,
  TraceFlag,
  TraceFlagLogType as ToolingTraceFlagLogType
} from '@salesforce/effect-schemas/api/toolingRest';
import { DebugLevelId, SalesforceId } from '@salesforce/effect-schemas/ids';
import * as Option from 'effect/Option';
import * as Record from 'effect/Record';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import * as Struct from 'effect/Struct';
import { LogCategoryLevelSchema as LogCategoryLevel } from '../logging.js';
import { optionalToolingField } from '../toolingFields.js';

/** TraceFlag.LogType values supported by the public Apex API. */
export const TraceFlagLogType = ToolingTraceFlagLogType.pick(['USER_DEBUG', 'DEVELOPER_LOG', 'CLASS_TRACING']);
export type TraceFlagLogType = typeof TraceFlagLogType.Type;

/** Tooling API fields only; hosts own entity-name resolution and active-state presentation. */
export const TraceFlagRecordSchema = TraceFlag.mapFields(recordFields => ({
  Id: recordFields.Id,
  LogType: TraceFlagLogType,
  StartDate: optionalToolingField(Schema.String),
  ExpirationDate: optionalToolingField(Schema.String),
  DebugLevelId: optionalToolingField(DebugLevelId),
  DebugLevel: optionalToolingField(Schema.Struct({ DeveloperName: optionalToolingField(Schema.String) })),
  TracedEntityId: optionalToolingField(SalesforceId)
})).annotate({ identifier: 'TraceFlagRecord' });
export type TraceFlagRecord = typeof TraceFlagRecordSchema.Type;

/** Fields needed to renew a flag; CLI accepts absent expiration dates. */
export const TraceFlagForEntitySchema = TraceFlagRecordSchema.mapFields(
  Struct.pick(['Id', 'StartDate', 'ExpirationDate', 'DebugLevelId', 'DebugLevel'])
).annotate({ identifier: 'TraceFlagForEntity' });
export type TraceFlagForEntity = typeof TraceFlagForEntitySchema.Type;

/** null or a missing category decodes to NONE. */
const ToolingLogCategoryLevel = optionalToolingField(LogCategoryLevel).pipe(
  Schema.decodeTo(LogCategoryLevel, {
    decode: SchemaGetter.transformOptional(value => Option.some(Option.getOrElse(value, () => undefined) ?? 'NONE')),
    encode: SchemaGetter.transform(value => value)
  })
);

const debugLevelFields = DebugLevel.fields;
const logCategoryDescriptions = {
  ApexCode: 'Apex code execution: DML, SOQL/SOSL, triggers, and test methods.',
  ApexProfiling: 'Cumulative profiling info: namespace limits, emails sent.',
  Callout: 'Request-response XML from external web service and API calls.',
  Database: 'DML statements and inline SOQL/SOSL queries.',
  Nba: 'Einstein Next Best Action strategy execution.',
  System: 'System method calls such as System.debug().',
  Validation: 'Validation rule names and evaluation results.',
  Visualforce: 'Visualforce events, view state serialization/deserialization.',
  Wave: 'CRM Analytics (Wave) logging.',
  Workflow: 'Workflow rules, flows, and process builder actions.'
};
const debugLevelCategories = Struct.keys(logCategoryDescriptions);

/** Tooling API DebugLevel record — https://developer.salesforce.com/docs/atlas.en-us.api_tooling.meta/api_tooling/tooling_api_objects_debuglevel.htm */
export const DebugLevelRecordSchema = DebugLevel.mapFields(recordFields => ({
  Id: recordFields.Id.annotate({ description: 'Salesforce record ID of the DebugLevel.' }),
  DeveloperName: recordFields.DeveloperName.annotate({ description: 'Unique API name for this debug level.' }),
  MasterLabel: recordFields.MasterLabel.annotate({ description: 'User-facing label for this debug level.' }),
  Language: Schema.NullOr(DebugLevelLanguage).annotate({ description: 'Language of the MasterLabel.' }),
  ...Record.map(Struct.pick(recordFields, debugLevelCategories), (_, category) =>
    ToolingLogCategoryLevel.annotate({ description: logCategoryDescriptions[category] })
  )
})).annotate({ identifier: 'DebugLevelRecord' });
export type DebugLevelRecord = typeof DebugLevelRecordSchema.Type;

const OptionalLogCategoryLevel = Schema.optional(LogCategoryLevel);

/** Writes leave unspecified categories unchanged or at their server defaults. */
const debugLevelWriteCategories = Record.map(
  Struct.pick(DebugLevel$63_68.fields, [...debugLevelCategories, 'DataAccess']),
  () => OptionalLogCategoryLevel
);

export const CreateDebugLevelSchema = Schema.Struct({
  ...debugLevelWriteCategories,
  DeveloperName: debugLevelFields.DeveloperName,
  MasterLabel: debugLevelFields.MasterLabel
}).annotate({ identifier: 'CreateDebugLevel' });
export type CreateDebugLevel = typeof CreateDebugLevelSchema.Type;

export const UpdateDebugLevelSchema = Schema.Struct({
  ...Struct.omit(debugLevelWriteCategories, ['DataAccess']),
  DeveloperName: Schema.optional(debugLevelFields.DeveloperName),
  MasterLabel: Schema.optional(debugLevelFields.MasterLabel)
}).annotate({ identifier: 'UpdateDebugLevel' });
export type UpdateDebugLevel = typeof UpdateDebugLevelSchema.Type;
