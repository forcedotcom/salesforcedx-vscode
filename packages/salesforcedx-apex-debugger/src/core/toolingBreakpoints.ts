/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type SalesforceId } from '@salesforce/effect-schemas/branded';
import { create, destroy, type Session } from '@salesforce/sf-core';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

export const DEBUGGER_BREAKPOINT_ID_PREFIX = '07b';

export const BreakpointIdPrefix = Schema.String.check(Schema.isStartingWith(DEBUGGER_BREAKPOINT_ID_PREFIX));

class UnexpectedApexDebuggerBreakpointIdError extends Schema.TaggedError<UnexpectedApexDebuggerBreakpointIdError>()(
  'UnexpectedApexDebuggerBreakpointIdError',
  { message: Schema.String }
) {}

const requireBreakpointId = Effect.filterOrFail<SalesforceId, UnexpectedApexDebuggerBreakpointIdError>(
  Schema.is(BreakpointIdPrefix),
  id => new UnexpectedApexDebuggerBreakpointIdError({ message: `Unexpected ApexDebuggerBreakpoint ID: ${id}` })
);

export const createLineBreakpoint = (session: Session, sessionId: SalesforceId, typeref: string, line: number) =>
  create(session, {
    sObject: 'ApexDebuggerBreakpoint',
    tooling: true,
    fields: { SessionId: sessionId, FileName: typeref, Line: line, IsEnabled: true, Type: 'Line' }
  }).pipe(
    Effect.map(({ id }) => id),
    requireBreakpointId,
    Effect.runPromise
  );

export const deleteBreakpoint = (session: Session, breakpointId: SalesforceId) =>
  destroy(session, {
    sObject: 'ApexDebuggerBreakpoint',
    tooling: true,
    recordId: breakpointId
  }).pipe(
    Effect.map(({ id }) => id),
    requireBreakpointId,
    Effect.runPromise
  );

export const createExceptionBreakpoint = (session: Session, sessionId: SalesforceId, typeref: string) =>
  create(session, {
    sObject: 'ApexDebuggerBreakpoint',
    tooling: true,
    fields: { SessionId: sessionId, FileName: typeref, IsEnabled: true, Type: 'Exception' }
  }).pipe(
    Effect.map(({ id }) => id),
    requireBreakpointId,
    Effect.runPromise
  );
