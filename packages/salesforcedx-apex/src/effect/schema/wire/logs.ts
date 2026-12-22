/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import { ApexLog } from '@salesforce/effect-schemas/api/toolingRest';
import { UserId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import { optionalToolingField } from '../toolingFields.js';

const ToolingAttributes = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));

const LogUserSchema = Schema.Struct({
  Name: optionalToolingField(Schema.String),
  attributes: ToolingAttributes
});

/** Apex Node's query projection preserves open metadata, finite lengths/durations, and branded User IDs. */
export const ApexLogRecordSchema = ApexLog.mapFields(fields => ({
  Id: Schema.required(fields.Id),
  attributes: ToolingAttributes,
  Application: fields.Application.pipe(Schema.required, optionalToolingField),
  DurationMilliseconds: optionalToolingField(Schema.Finite),
  Location: optionalToolingField(Schema.String),
  LogLength: Schema.Finite,
  LogUserId: optionalToolingField(UserId),
  LogUser: optionalToolingField(LogUserSchema),
  Operation: fields.Operation.pipe(Schema.required, optionalToolingField),
  Request: fields.Request.pipe(Schema.required, optionalToolingField),
  StartTime: Schema.required(fields.StartTime),
  Status: Schema.required(fields.Status)
})).annotate({ identifier: 'ApexLogRecord' });
export type ApexLogRecord = typeof ApexLogRecordSchema.Type;

export const ApexLogListItem = ApexLogRecordSchema.annotate({ identifier: 'ApexLogListItem' });
export type ApexLogListItem = ApexLogRecord;

export const ApexLogPageSchema = QueryEnvelope(ApexLogListItem).annotate({ identifier: 'ApexLogPage' });
