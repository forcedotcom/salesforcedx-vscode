/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexLogId, UserId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import { QueryPageSchema } from '../queryPage.js';
import { optionalToolingField } from '../toolingFields.js';

const ToolingAttributes = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));

const LogUserSchema = Schema.Struct({
  Name: optionalToolingField(Schema.String),
  attributes: ToolingAttributes
});

/** ApexLog record from Tooling API query (Id, LogLength, StartTime, Status required per API reference). */
export const ApexLogRecordSchema = Schema.Struct({
  Id: ApexLogId,
  attributes: ToolingAttributes,
  Application: optionalToolingField(Schema.String),
  DurationMilliseconds: optionalToolingField(Schema.Finite),
  Location: optionalToolingField(Schema.String),
  LogLength: Schema.Finite,
  LogUserId: optionalToolingField(UserId),
  LogUser: optionalToolingField(LogUserSchema),
  Operation: optionalToolingField(Schema.String),
  Request: optionalToolingField(Schema.String),
  StartTime: Schema.String,
  Status: Schema.String
}).annotate({ identifier: 'ApexLogRecord' });
export type ApexLogRecord = typeof ApexLogRecordSchema.Type;

export const ApexLogListItem = ApexLogRecordSchema.annotate({ identifier: 'ApexLogListItem' });
export type ApexLogListItem = ApexLogRecord;

export const ApexLogPageSchema = QueryPageSchema(ApexLogListItem).annotate({ identifier: 'ApexLogPage' });
