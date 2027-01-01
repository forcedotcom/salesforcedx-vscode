/*
 * Copyright (c) 2027, salesforce.com, inc.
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
const debuggerEvent = <const Type extends string>(type: Type) =>
  Schema.Struct({
    SessionId: Schema.String,
    Type: Schema.tag(type),
    RequestId: optionalString,
    BreakpointId: optionalString,
    Description: optionalString,
    FileName: optionalString,
    Line: optionalDebuggerField(Schema.Int),
    Stacktrace: optionalString
  });

export const ApexDebuggerEvent = Schema.Union([
  debuggerEvent('ApexException'),
  debuggerEvent('Debug'),
  debuggerEvent('HeartBeat'),
  debuggerEvent('LogLine'),
  debuggerEvent('OrgChange'),
  debuggerEvent('Ready'),
  debuggerEvent('RequestStarted'),
  debuggerEvent('RequestFinished'),
  debuggerEvent('Resumed'),
  debuggerEvent('SessionTerminated'),
  debuggerEvent('Stopped'),
  debuggerEvent('SystemInfo'),
  debuggerEvent('SystemGack'),
  debuggerEvent('SystemWarning')
]).pipe(Schema.toTaggedUnion('Type'));

const DebuggerEnvelope = CometdPushTopicEvent(ApexDebuggerEvent);

export type DebuggerMessage = typeof DebuggerEnvelope.Type.data;
export const decodeDebuggerEnvelope = Schema.decodeUnknownResult(DebuggerEnvelope);
