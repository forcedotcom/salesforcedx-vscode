/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SObjectSchema } from '@salesforce/soql-builder-ui/sObjectSchema';
import * as Schema from 'effect/Schema';

export const MessageType = {
  UI_ACTIVATED: 'ui_activated',
  UI_SOQL_CHANGED: 'ui_soql_changed',
  UI_TELEMETRY: 'ui_telemetry',
  SOBJECT_METADATA_REQUEST: 'sobject_metadata_request',
  SOBJECT_METADATA_RESPONSE: 'sobject_metadata_response',
  SOBJECTS_REQUEST: 'sobjects_request',
  SOBJECTS_RESPONSE: 'sobjects_response',
  TEXT_SOQL_CHANGED: 'text_soql_changed',
  RUN_SOQL_QUERY: 'run_query',
  CONNECTION_CHANGED: 'connection_changed',
  RUN_SOQL_QUERY_DONE: 'run_query_done',
  NO_DEFAULT_ORG: 'no_default_org',
  GET_QUERY_PLAN: 'get_query_plan',
  GET_QUERY_PLAN_DONE: 'get_query_plan_done',
  SET_DEFAULT_ORG: 'set_default_org'
} as const;

export type MessageType = (typeof MessageType)[keyof typeof MessageType];

export type SObjectMetadata = Pick<Schema.Schema.Type<typeof SObjectSchema>, 'fields'>;

const eventWithoutPayload = <T extends MessageType>(type: T) => Schema.Struct({ type: Schema.Literal(type) });

const UiActivatedEventSchema = eventWithoutPayload(MessageType.UI_ACTIVATED);
const SObjectsRequestEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.SOBJECTS_REQUEST)
});
const RunSoqlQueryEventSchema = Schema.Struct({ type: Schema.Literal(MessageType.RUN_SOQL_QUERY), payload: Schema.Boolean });
const RunSoqlQueryDoneEventSchema = eventWithoutPayload(MessageType.RUN_SOQL_QUERY_DONE);
const ConnectionChangedEventSchema = eventWithoutPayload(MessageType.CONNECTION_CHANGED);
const NoDefaultOrgEventSchema = eventWithoutPayload(MessageType.NO_DEFAULT_ORG);
const GetQueryPlanEventSchema = Schema.Struct({ type: Schema.Literal(MessageType.GET_QUERY_PLAN), payload: Schema.Boolean });
const GetQueryPlanDoneEventSchema = eventWithoutPayload(MessageType.GET_QUERY_PLAN_DONE);
const SetDefaultOrgEventSchema = eventWithoutPayload(MessageType.SET_DEFAULT_ORG);
const UiSoqlChangedEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.UI_SOQL_CHANGED),
  payload: Schema.String
});
const UiTelemetryEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.UI_TELEMETRY),
  payload: Schema.Record(Schema.String, Schema.Unknown)
});
const SObjectMetadataRequestEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.SOBJECT_METADATA_REQUEST),
  payload: Schema.String
});
const SObjectMetadataResponseEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.SOBJECT_METADATA_RESPONSE),
  payload: SObjectSchema
});
const SObjectsResponseEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.SOBJECTS_RESPONSE),
  payload: Schema.Array(Schema.String)
});
const TextSoqlChangedEventSchema = Schema.Struct({
  type: Schema.Literal(MessageType.TEXT_SOQL_CHANGED),
  payload: Schema.String
});

export const UiToHostSoqlEditorEventSchema = Schema.Union([
  UiActivatedEventSchema,
  SObjectsRequestEventSchema,
  RunSoqlQueryEventSchema,
  GetQueryPlanEventSchema,
  SetDefaultOrgEventSchema,
  UiSoqlChangedEventSchema,
  UiTelemetryEventSchema,
  SObjectMetadataRequestEventSchema
]);

export type UiToHostSoqlEditorEvent = Schema.Schema.Type<typeof UiToHostSoqlEditorEventSchema>;

export const HostToUiSoqlEditorEventSchema = Schema.Union([
  SObjectMetadataResponseEventSchema,
  SObjectsResponseEventSchema,
  TextSoqlChangedEventSchema,
  ConnectionChangedEventSchema,
  NoDefaultOrgEventSchema,
  RunSoqlQueryDoneEventSchema,
  GetQueryPlanDoneEventSchema
]);

export type HostToUiSoqlEditorEvent = Schema.Schema.Type<typeof HostToUiSoqlEditorEventSchema>;

export type SoqlEditorEvent = UiToHostSoqlEditorEvent | HostToUiSoqlEditorEvent;
