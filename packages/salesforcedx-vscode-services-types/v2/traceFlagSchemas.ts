/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  DebugLevel,
  DebugLevelLanguage,
  LogCategoryLevel as ToolingCategoryLevel,
  TraceFlag,
  TraceFlagLogType as ToolingTraceFlagLogType
} from '@salesforce/effect-schemas/api/toolingRest';
import { DebugLevelId, SalesforceId, TraceFlagId } from '@salesforce/effect-schemas/ids';
import * as DateTime from 'effect/DateTime';
import * as Option from 'effect/Option';
import * as Record from 'effect/Record';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import * as Struct from 'effect/Struct';
import { optionalToolingField } from './toolingFields.js';

/** TraceFlag.LogType values supported by the V2 API. */
export const TraceFlagLogType = ToolingTraceFlagLogType.pick(['USER_DEBUG', 'DEVELOPER_LOG', 'CLASS_TRACING']);
export type TraceFlagLogType = typeof TraceFlagLogType.Type;

export const ToolingTraceFlagRecordSchema = TraceFlag.mapFields(recordFields => ({
  Id: recordFields.Id,
  LogType: TraceFlagLogType,
  StartDate: optionalToolingField(Schema.String),
  ExpirationDate: Schema.String,
  DebugLevelId: optionalToolingField(DebugLevelId),
  DebugLevel: optionalToolingField(Schema.Struct({ DeveloperName: optionalToolingField(Schema.String) })),
  TracedEntityId: optionalToolingField(SalesforceId),
  TracedEntityName: optionalToolingField(Schema.String)
}));
export const TraceFlagItemStruct = Schema.Struct({
  id: Schema.String,
  debugLevelId: Schema.optional(Schema.String),
  debugLevelName: Schema.optional(Schema.String),
  tracedEntityName: Schema.optional(Schema.String),
  tracedEntityId: Schema.optional(Schema.String),
  logType: TraceFlagLogType,
  startDate: Schema.optional(Schema.DateFromString),
  expirationDate: Schema.DateFromString,
  isActive: Schema.Boolean
});
/** Preserve wire null/blank start dates and JavaScript Date parsing/encoding from the V3 decoder. */
export const TraceFlagItemSchema = ToolingTraceFlagRecordSchema.pipe(
  Schema.decodeTo(TraceFlagItemStruct, {
    decode: SchemaGetter.transform(record => ({
      id: record.Id,
      debugLevelId: record.DebugLevelId,
      debugLevelName: record.DebugLevel?.DeveloperName,
      tracedEntityId: record.TracedEntityId,
      tracedEntityName: record.TracedEntityName,
      logType: record.LogType,
      startDate: record.StartDate?.trim() ? record.StartDate : undefined,
      expirationDate: record.ExpirationDate,
      isActive: Date.parse(record.ExpirationDate) > DateTime.nowUnsafe().pipe(DateTime.toEpochMillis)
    })),
    encode: SchemaGetter.transform(item => ({
      Id: Schema.decodeSync(TraceFlagId)(item.id),
      LogType: item.logType,
      ExpirationDate: item.expirationDate,
      DebugLevelId: item.debugLevelId ? Schema.decodeSync(DebugLevelId)(item.debugLevelId) : undefined,
      DebugLevel: item.debugLevelName ? { DeveloperName: item.debugLevelName } : undefined,
      TracedEntityId: item.tracedEntityId ? Schema.decodeSync(SalesforceId)(item.tracedEntityId) : undefined,
      TracedEntityName: item.tracedEntityName,
      StartDate: item.startDate
    }))
  })
);
export type TraceFlagItem = typeof TraceFlagItemSchema.Type;
// Keep V2's existing category level type and literal order.
const LogCategoryLevel = ToolingCategoryLevel.pick([
  'NONE',
  'ERROR',
  'WARN',
  'INFO',
  'DEBUG',
  'FINE',
  'FINER',
  'FINEST'
]);
/** Null or missing Tooling categories default to NONE, without coercing other values. */
const ToolingLogCategoryLevel = optionalToolingField(LogCategoryLevel).pipe(
  Schema.decodeTo(LogCategoryLevel, {
    decode: SchemaGetter.transformOptional(value => Option.some(Option.getOrElse(value, () => undefined) ?? 'NONE')),
    encode: SchemaGetter.transform(value => value)
  })
);
export const ToolingDebugLevelStruct = DebugLevel.mapFields(recordFields => ({
  Id: recordFields.Id,
  ...Struct.pick(recordFields, ['DeveloperName', 'MasterLabel']),
  Language: Schema.NullOr(DebugLevelLanguage),
  ...Record.map(
    Struct.pick(recordFields, [
      'ApexCode',
      'ApexProfiling',
      'Callout',
      'Database',
      'Nba',
      'System',
      'Validation',
      'Visualforce',
      'Wave',
      'Workflow'
    ]),
    () => ToolingLogCategoryLevel
  )
}));
export const CreateDebugLevelStruct = ToolingDebugLevelStruct.mapFields(recordFields => ({
  ...Struct.omit(recordFields, ['Id', 'Language']),
  DataAccess: Schema.optional(LogCategoryLevel)
}));
export type CreateDebugLevelPayload = typeof CreateDebugLevelStruct.Type;
const fields = ToolingDebugLevelStruct.fields;
export const DebugLevelItemSchema = Schema.Struct({
  // Presentation item: plain string ID like TraceFlagItemStruct; wire schemas above carry the brand.
  id: Schema.String,
  developerName: fields.DeveloperName,
  masterLabel: fields.MasterLabel,
  language: fields.Language,
  apexCode: fields.ApexCode,
  apexProfiling: fields.ApexProfiling,
  callout: fields.Callout,
  database: fields.Database,
  nba: fields.Nba,
  system: fields.System,
  validation: fields.Validation,
  visualforce: fields.Visualforce,
  wave: fields.Wave,
  workflow: fields.Workflow
}).pipe(
  Schema.encodeKeys({
    id: 'Id',
    developerName: 'DeveloperName',
    masterLabel: 'MasterLabel',
    language: 'Language',
    apexCode: 'ApexCode',
    apexProfiling: 'ApexProfiling',
    callout: 'Callout',
    database: 'Database',
    nba: 'Nba',
    system: 'System',
    validation: 'Validation',
    visualforce: 'Visualforce',
    wave: 'Wave',
    workflow: 'Workflow'
  })
);
export type DebugLevelItem = typeof DebugLevelItemSchema.Type;
