/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { DebugLevelId, SalesforceId, TraceFlagId } from '@salesforce/effect-schemas/ids';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import * as Struct from 'effect/Struct';
import { LOG_CATEGORY_LEVELS } from '../../../execute/types.js';
import { optionalToolingField } from '../toolingFields.js';

/** TraceFlag.LogType values — https://developer.salesforce.com/docs/atlas.en-us.api_tooling.meta/api_tooling/tooling_api_objects_traceflag.htm */
export const TraceFlagLogType = Schema.Literals(['USER_DEBUG', 'DEVELOPER_LOG', 'CLASS_TRACING']);
export type TraceFlagLogType = typeof TraceFlagLogType.Type;

/** Tooling API fields only; hosts own entity-name resolution and active-state presentation. */
export const TraceFlagRecordSchema = Schema.Struct({
  Id: TraceFlagId,
  LogType: TraceFlagLogType,
  StartDate: optionalToolingField(Schema.String),
  ExpirationDate: optionalToolingField(Schema.String),
  DebugLevelId: optionalToolingField(DebugLevelId),
  DebugLevel: optionalToolingField(Schema.Struct({ DeveloperName: optionalToolingField(Schema.String) })),
  TracedEntityId: optionalToolingField(SalesforceId)
}).annotate({ identifier: 'TraceFlagRecord' });
export type TraceFlagRecord = typeof TraceFlagRecordSchema.Type;

/** Fields needed to renew a flag; CLI accepts absent expiration dates. */
export const TraceFlagForEntitySchema = TraceFlagRecordSchema.mapFields(
  Struct.pick(['Id', 'StartDate', 'ExpirationDate', 'DebugLevelId', 'DebugLevel'])
).annotate({ identifier: 'TraceFlagForEntity' });
export type TraceFlagForEntity = typeof TraceFlagForEntitySchema.Type;

/** Cumulative verbosity shared by all DebugLevel categories: FINE includes DEBUG, INFO, WARN, and ERROR. https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/code_setting_debug_log_levels.htm */
export const LogCategoryLevel = Schema.Literals(LOG_CATEGORY_LEVELS);
export type LogCategoryLevel = typeof LogCategoryLevel.Type;

/** null or a missing category decodes to NONE. */
const ToolingLogCategoryLevel = optionalToolingField(LogCategoryLevel).pipe(
  Schema.decodeTo(LogCategoryLevel, {
    decode: SchemaGetter.transformOptional(value => Option.some(Option.getOrElse(value, () => undefined) ?? 'NONE')),
    encode: SchemaGetter.transform(value => value)
  })
);

/** Tooling API DebugLevel record — https://developer.salesforce.com/docs/atlas.en-us.api_tooling.meta/api_tooling/tooling_api_objects_debuglevel.htm */
export const DebugLevelRecordSchema = Schema.Struct({
  Id: DebugLevelId.annotate({ description: 'Salesforce record ID of the DebugLevel.' }),
  DeveloperName: Schema.String.annotate({ description: 'Unique API name for this debug level.' }),
  MasterLabel: Schema.String.annotate({ description: 'User-facing label for this debug level.' }),
  Language: Schema.NullOr(Schema.String).annotate({ description: 'Language of the MasterLabel.' }),
  ApexCode: ToolingLogCategoryLevel.annotate({
    description: 'Apex code execution: DML, SOQL/SOSL, triggers, and test methods.'
  }),
  ApexProfiling: ToolingLogCategoryLevel.annotate({
    description: 'Cumulative profiling info: namespace limits, emails sent.'
  }),
  Callout: ToolingLogCategoryLevel.annotate({
    description: 'Request-response XML from external web service and API calls.'
  }),
  Database: ToolingLogCategoryLevel.annotate({ description: 'DML statements and inline SOQL/SOSL queries.' }),
  Nba: ToolingLogCategoryLevel.annotate({ description: 'Einstein Next Best Action strategy execution.' }),
  System: ToolingLogCategoryLevel.annotate({ description: 'System method calls such as System.debug().' }),
  Validation: ToolingLogCategoryLevel.annotate({ description: 'Validation rule names and evaluation results.' }),
  Visualforce: ToolingLogCategoryLevel.annotate({
    description: 'Visualforce events, view state serialization/deserialization.'
  }),
  Wave: ToolingLogCategoryLevel.annotate({ description: 'CRM Analytics (Wave) logging.' }),
  Workflow: ToolingLogCategoryLevel.annotate({
    description: 'Workflow rules, flows, and process builder actions.'
  })
}).annotate({ identifier: 'DebugLevelRecord' });
export type DebugLevelRecord = typeof DebugLevelRecordSchema.Type;

/** Writes leave unspecified categories unchanged or at their server defaults. */
const DebugLevelCategoriesSchema = Schema.Struct({
  ApexCode: Schema.optional(LogCategoryLevel),
  ApexProfiling: Schema.optional(LogCategoryLevel),
  Callout: Schema.optional(LogCategoryLevel),
  Database: Schema.optional(LogCategoryLevel),
  Nba: Schema.optional(LogCategoryLevel),
  System: Schema.optional(LogCategoryLevel),
  Validation: Schema.optional(LogCategoryLevel),
  Visualforce: Schema.optional(LogCategoryLevel),
  Wave: Schema.optional(LogCategoryLevel),
  Workflow: Schema.optional(LogCategoryLevel)
});

export const CreateDebugLevelSchema = Schema.Struct({
  ...DebugLevelCategoriesSchema.fields,
  DataAccess: Schema.optional(LogCategoryLevel),
  DeveloperName: Schema.String,
  MasterLabel: Schema.String
}).annotate({ identifier: 'CreateDebugLevel' });
export type CreateDebugLevel = typeof CreateDebugLevelSchema.Type;

export const UpdateDebugLevelSchema = Schema.Struct({
  ...DebugLevelCategoriesSchema.fields,
  DeveloperName: Schema.optional(Schema.String),
  MasterLabel: Schema.optional(Schema.String)
}).annotate({ identifier: 'UpdateDebugLevel' });
export type UpdateDebugLevel = typeof UpdateDebugLevelSchema.Type;
