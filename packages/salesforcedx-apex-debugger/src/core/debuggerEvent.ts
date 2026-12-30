/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { CometdPushTopicEvent } from '@salesforce/effect-schemas/api/cometdControl';
import * as Option from 'effect/Option';
import { isNotNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

const optionalDebuggerField = <S extends Schema.Top>(schema: S) =>
  schema.pipe(
    Schema.NullOr,
    Schema.optional,
    Schema.decodeTo(schema.pipe(Schema.toType, Schema.optional), {
      decode: SchemaGetter.transformOptional(Option.filter(isNotNull)),
      encode: SchemaGetter.passthroughSubtype()
    })
  );

const optionalString = optionalDebuggerField(Schema.String);
const ApexDebuggerEvent = Schema.Struct({
  SessionId: Schema.String,
  Type: Schema.Literals([
    'ApexException',
    'Debug',
    'HeartBeat',
    'LogLine',
    'OrgChange',
    'Ready',
    'RequestStarted',
    'RequestFinished',
    'Resumed',
    'SessionTerminated',
    'Stopped',
    'SystemInfo',
    'SystemGack',
    'SystemWarning'
  ]),
  RequestId: optionalString,
  BreakpointId: optionalString,
  Description: optionalString,
  FileName: optionalString,
  Line: optionalDebuggerField(Schema.Int),
  Stacktrace: optionalString
});

const DebuggerEnvelope = CometdPushTopicEvent(ApexDebuggerEvent);

export type DebuggerMessage = typeof DebuggerEnvelope.Type.data;
export const decodeDebuggerEnvelope = Schema.decodeUnknownResult(DebuggerEnvelope);
