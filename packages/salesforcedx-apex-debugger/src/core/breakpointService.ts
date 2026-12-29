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
import { type ExceptionBreakpointInfo } from '../breakpoints/exceptionBreakpoint';
import { type ApexBreakpointLocation, type LineBreakpointsInTyperef } from '../breakpoints/lineBreakpoint';

export const DEBUGGER_BREAKPOINT_ID_PREFIX = '07b';

const BreakpointIdPrefix = Schema.String.check(Schema.isStartingWith(DEBUGGER_BREAKPOINT_ID_PREFIX));

class UnexpectedApexDebuggerBreakpointIdError extends Schema.TaggedError<UnexpectedApexDebuggerBreakpointIdError>()(
  'UnexpectedApexDebuggerBreakpointIdError',
  { message: Schema.String }
) {}

const requireBreakpointId = Effect.filterOrFail<SalesforceId, UnexpectedApexDebuggerBreakpointIdError>(
  Schema.is(BreakpointIdPrefix),
  id => new UnexpectedApexDebuggerBreakpointIdError({ message: `Unexpected ApexDebuggerBreakpoint ID: ${id}` })
);

export class BreakpointService {
  private lineNumberMapping: Map<string, LineBreakpointsInTyperef[]> = new Map();
  private typerefMapping: Map<string, string> = new Map();
  private lineBreakpointCache: Map<string, ApexBreakpointLocation[]> = new Map();
  private exceptionBreakpointCache: Map<string, SalesforceId> = new Map();

  public setValidLines(
    lineNumberMapping: Map<string, LineBreakpointsInTyperef[]>,
    typerefMapping: Map<string, string>
  ): void {
    this.lineNumberMapping = lineNumberMapping;
    this.typerefMapping = typerefMapping;
  }

  public hasLineNumberMapping(): boolean {
    return this.lineNumberMapping && this.lineNumberMapping.size > 0;
  }

  public isApexDebuggerBreakpointId(id: string): boolean {
    return id?.startsWith(DEBUGGER_BREAKPOINT_ID_PREFIX);
  }

  public getTyperefFor(uri: string, line: number): string | undefined {
    const linesInTyperefs = this.lineNumberMapping.get(uri);
    if (linesInTyperefs) {
      for (const linesInTyperef of linesInTyperefs) {
        if (linesInTyperef.lines.includes(line)) {
          return linesInTyperef.typeref;
        }
      }
    }
  }

  public getSourcePathFromTyperef(typeref: string): string | undefined {
    return this.typerefMapping.get(typeref);
  }

  public getSourcePathFromPartialTyperef(partialTyperef: string): string | undefined {
    for (const typeref of this.typerefMapping.keys()) {
      if (typeref.endsWith(partialTyperef)) {
        return this.typerefMapping.get(typeref);
      }
    }
  }

  public cacheLineBreakpoint(uriArg: string, lineArg: number, breakpointIdArg: SalesforceId) {
    if (!this.lineBreakpointCache.has(uriArg)) {
      this.lineBreakpointCache.set(uriArg, []);
    }
    this.lineBreakpointCache.get(uriArg)!.push({
      line: lineArg,
      breakpointId: breakpointIdArg
    });
  }

  public getLineBreakpointCache(): Map<string, ApexBreakpointLocation[]> {
    return this.lineBreakpointCache;
  }

  public getExceptionBreakpointCache(): Map<string, SalesforceId> {
    return this.exceptionBreakpointCache;
  }

  public getBreakpointsFor(uri: string): Set<number> {
    const lines: Set<number> = new Set();
    const existingBreakpoints = this.lineBreakpointCache.get(uri);
    if (existingBreakpoints) {
      for (const breakpointInfo of existingBreakpoints) {
        lines.add(breakpointInfo.line);
      }
    }
    return lines;
  }

  public createLineBreakpoint(
    session: Session,
    sessionId: SalesforceId,
    typeref: string,
    line: number
  ): Promise<SalesforceId> {
    return create(session, {
      sObject: 'ApexDebuggerBreakpoint',
      tooling: true,
      fields: { SessionId: sessionId, FileName: typeref, Line: line, IsEnabled: true, Type: 'Line' }
    }).pipe(
      Effect.map(({ id }) => id),
      requireBreakpointId,
      Effect.runPromise
    );
  }

  public deleteBreakpoint(session: Session, breakpointId: SalesforceId): Promise<SalesforceId> {
    return destroy(session, {
      sObject: 'ApexDebuggerBreakpoint',
      tooling: true,
      recordId: breakpointId
    }).pipe(
      Effect.map(({ id }) => id),
      requireBreakpointId,
      Effect.runPromise
    );
  }

  public async reconcileLineBreakpoints(
    session: Session,
    uri: string,
    sessionId: SalesforceId,
    clientLines: number[]
  ): Promise<Set<number>> {
    const knownBreakpoints = this.lineBreakpointCache.get(uri);
    if (knownBreakpoints) {
      for (let knownBpIdx = knownBreakpoints.length - 1; knownBpIdx >= 0; knownBpIdx--) {
        const knownBp = knownBreakpoints[knownBpIdx];
        if (!clientLines.includes(knownBp.line)) {
          try {
            await this.deleteBreakpoint(session, knownBp.breakpointId);
            knownBreakpoints.splice(knownBpIdx, 1);
          } catch {}
        }
      }
    }
    for (const clientLine of clientLines) {
      if (!knownBreakpoints?.find(knownBreakpoint => knownBreakpoint.line === clientLine)) {
        const typeref = this.getTyperefFor(uri, clientLine);
        if (typeref) {
          try {
            const breakpointId = await this.createLineBreakpoint(session, sessionId, typeref, clientLine);
            this.cacheLineBreakpoint(uri, clientLine, breakpointId);
          } catch {}
        }
      }
    }
    return this.getBreakpointsFor(uri);
  }

  public createExceptionBreakpoint(session: Session, sessionId: SalesforceId, typeref: string): Promise<SalesforceId> {
    return create(session, {
      sObject: 'ApexDebuggerBreakpoint',
      tooling: true,
      fields: { SessionId: sessionId, FileName: typeref, IsEnabled: true, Type: 'Exception' }
    }).pipe(
      Effect.map(({ id }) => id),
      requireBreakpointId,
      Effect.runPromise
    );
  }

  public async reconcileExceptionBreakpoints(
    session: Session,
    sessionId: SalesforceId,
    info: ExceptionBreakpointInfo
  ): Promise<void> {
    const knownBreakpointId = this.exceptionBreakpointCache.get(info.typeref);
    if (knownBreakpointId && info.breakMode === 'never') {
      await this.deleteBreakpoint(session, knownBreakpointId);
      this.exceptionBreakpointCache.delete(info.typeref);
    } else if (!knownBreakpointId && info.breakMode === 'always') {
      const createdBreakpointId = await this.createExceptionBreakpoint(session, sessionId, info.typeref);
      this.exceptionBreakpointCache.set(info.typeref, createdBreakpointId);
    }
  }
}
