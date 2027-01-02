/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type SalesforceId } from '@salesforce/effect-schemas/branded';
import { type Session } from '@salesforce/sf-core';
import * as Effect from 'effect/Effect';
import { type ExceptionBreakpointInfo } from '../breakpoints/exceptionBreakpoint';
import { type ApexBreakpointLocation, type LineBreakpointsInTyperef } from '../breakpoints/lineBreakpoint';
import { createExceptionBreakpoint, createLineBreakpoint, deleteBreakpoint } from './toolingBreakpoints';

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

  public reconcileLineBreakpoints(session: Session, uri: string, sessionId: SalesforceId, clientLines: number[]) {
    return Effect.gen({ self: this }, function* () {
      const knownBreakpoints = this.lineBreakpointCache.get(uri);
      if (knownBreakpoints) {
        for (let knownBpIdx = knownBreakpoints.length - 1; knownBpIdx >= 0; knownBpIdx--) {
          const knownBp = knownBreakpoints[knownBpIdx];
          if (!clientLines.includes(knownBp.line)) {
            yield* deleteBreakpoint(session, knownBp.breakpointId).pipe(
              Effect.tap(() => Effect.sync(() => knownBreakpoints.splice(knownBpIdx, 1))),
              Effect.ignoreCause
            );
          }
        }
      }
      for (const clientLine of clientLines) {
        if (!knownBreakpoints?.find(knownBreakpoint => knownBreakpoint.line === clientLine)) {
          const typeref = this.getTyperefFor(uri, clientLine);
          if (typeref) {
            yield* createLineBreakpoint(session, sessionId, typeref, clientLine).pipe(
              Effect.tap(breakpointId => Effect.sync(() => this.cacheLineBreakpoint(uri, clientLine, breakpointId))),
              Effect.ignoreCause
            );
          }
        }
      }
      return this.getBreakpointsFor(uri);
    });
  }

  public reconcileExceptionBreakpoints(
    session: Session,
    sessionId: SalesforceId,
    info: ExceptionBreakpointInfo
  ): Effect.Effect<void, Effect.Error<ReturnType<typeof deleteBreakpoint | typeof createExceptionBreakpoint>>> {
    return Effect.gen({ self: this }, function* () {
      const knownBreakpointId = this.exceptionBreakpointCache.get(info.typeref);
      if (knownBreakpointId && info.breakMode === 'never') {
        yield* deleteBreakpoint(session, knownBreakpointId);
        this.exceptionBreakpointCache.delete(info.typeref);
      } else if (!knownBreakpointId && info.breakMode === 'always') {
        this.exceptionBreakpointCache.set(
          info.typeref,
          yield* createExceptionBreakpoint(session, sessionId, info.typeref)
        );
      }
    });
  }
}
