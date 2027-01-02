/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SalesforceId } from '@salesforce/effect-schemas/branded';
import { type Session, SObjectDmlError } from '@salesforce/sf-core';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { BreakpointService } from '../../../src/core/breakpointService';
import * as toolingBreakpoints from '../../../src/core/toolingBreakpoints';

describe('breakpointService Unit Tests.', () => {
  const bpId = SalesforceId.make(`${toolingBreakpoints.DEBUGGER_BREAKPOINT_ID_PREFIX}000000000001`);
  const existingBpId = SalesforceId.make(`${toolingBreakpoints.DEBUGGER_BREAKPOINT_ID_PREFIX}000000000002`);
  const deleteError = new SObjectDmlError({
    packageName: '@salesforce/sf-core',
    message: 'Could not delete breakpoint',
    statusCode: 400,
    errorCode: 'DELETE_FAILED',
    sObject: 'ApexDebuggerBreakpoint'
  });
  const sessionId = SalesforceId.make('07a000000000001');
  const session = {} as Session;

  let breakpointService: BreakpointService;
  beforeEach(() => {
    breakpointService = new BreakpointService();
  });

  it('Should be able to construct an instance.', () => {
    expect(breakpointService).toBeDefined();
  });

  it('Should be able to call setValidLines.', () => {
    const lineNumberMapping = new Map([['test', []]]);
    const typerefMapping = new Map();
    breakpointService.setValidLines(lineNumberMapping, typerefMapping);
    expect(breakpointService.hasLineNumberMapping()).toBeTruthy();
  });

  it('Should return false if hasLineNumberMapping is empty.', () => {
    const lineNumberMapping = new Map();
    const typerefMapping = new Map();
    breakpointService.setValidLines(lineNumberMapping, typerefMapping);
    expect(breakpointService.hasLineNumberMapping()).toBeFalsy();
  });

  describe('BreakpointIdPrefix', () => {
    it('Should return false if isApexDebuggerBreakpointId is empty.', () => {
      expect(Schema.is(toolingBreakpoints.BreakpointIdPrefix)('')).toBeFalsy();
    });

    it('Should return false if isApexDebuggerBreakpointId is not the debugger id.', () => {
      expect(Schema.is(toolingBreakpoints.BreakpointIdPrefix)('NOT_THE_DEBUGGER_ID')).toBeFalsy();
    });

    it('Should return true if isApexDebuggerBreakpointId is not value.', () => {
      const idWithBP = `${toolingBreakpoints.DEBUGGER_BREAKPOINT_ID_PREFIX}dfadfw32f`;
      const hasBP = Schema.is(toolingBreakpoints.BreakpointIdPrefix)(idWithBP);
      expect(hasBP).toBeTruthy();
    });
  });

  describe('getTyperefFor()', () => {
    it('Should return undefined if getTyperefFor is empty.', () => {
      const typeref = breakpointService.getTyperefFor('test', 1);
      expect(typeref).toBeUndefined();
    });

    it('Should return undefined if the line is not found.', () => {
      const lineNumberMapping = new Map([
        [
          'test',
          [
            {
              typeref: 'test',
              lines: [2]
            }
          ]
        ]
      ]);
      const typerefMapping = new Map();
      breakpointService.setValidLines(lineNumberMapping, typerefMapping);
      const typeref = breakpointService.getTyperefFor('test', 1);
      expect(typeref).toBeUndefined();
    });

    it('Should return the typeref if the line is found.', () => {
      const lineNumberMapping = new Map([
        [
          'test',
          [
            {
              typeref: 'test',
              lines: [1]
            }
          ]
        ]
      ]);
      const typerefMapping = new Map();
      breakpointService.setValidLines(lineNumberMapping, typerefMapping);
      const typeref = breakpointService.getTyperefFor('test', 1);
      expect(typeref).toBe('test');
    });
  });

  describe('getSourcePathFromTyperef()', () => {
    it('Should return undefined if getSourcePathFromTyperef is empty.', () => {
      const typeref = breakpointService.getSourcePathFromTyperef('test');
      expect(typeref).toBeUndefined();
    });

    it('Should return typeref if getSourcePathFromTyperef is not empty.', () => {
      const typerefMapping = new Map([['test', 'test']]);
      breakpointService.setValidLines(new Map(), typerefMapping);
      const typeref = breakpointService.getSourcePathFromTyperef('test');
      expect(typeref).toBe('test');
    });
  });

  describe('getSourcePathFromPartialTyperef()', () => {
    it('Should return undefined if getSourcePathFromPartialTyperef is empty.', () => {
      const typeref = breakpointService.getSourcePathFromPartialTyperef('test');
      expect(typeref).toBeUndefined();
    });

    it('Should return typeref if getSourcePathFromPartialTyperef is not empty.', () => {
      const typerefMapping = new Map([['test', 'test']]);
      breakpointService.setValidLines(new Map(), typerefMapping);
      const typeref = breakpointService.getSourcePathFromPartialTyperef('test');
      expect(typeref).toBe('test');
    });
  });

  describe('cacheLineBreakpoint()', () => {
    it('Should return undefined if cacheLineBreakpoint is empty.', () => {
      breakpointService.cacheLineBreakpoint('test', 1, bpId);
      const cache = breakpointService.getLineBreakpointCache();
      expect(cache).toBeDefined();
    });

    it('Should add a new line breakpoint to the cache.', () => {
      breakpointService.cacheLineBreakpoint('test', 1, bpId);
      const cache = breakpointService.getLineBreakpointCache();
      expect(cache.get('test')).toBeDefined();
    });
  });

  describe('getBreakpointsFor()', () => {
    it('Should return undefined if getBreakpointsFor is empty.', () => {
      const cache = breakpointService.getBreakpointsFor('test');
      expect(cache).toBeDefined();
    });

    it('Should return a set of breakpoints.', () => {
      breakpointService.cacheLineBreakpoint('test', 1, bpId);
      const cache = breakpointService.getBreakpointsFor('test');
      expect(cache).toBeDefined();
    });
  });

  describe('getExceptionBreakpointCache()', () => {
    it('Should return undefined if getExceptionBreakpointCache is empty.', () => {
      const cache = breakpointService.getExceptionBreakpointCache();
      expect(cache).toBeDefined();
    });

    it('Should return a set of breakpoints.', () => {
      const cache = breakpointService.getExceptionBreakpointCache();
      expect(cache).toBeDefined();
    });
  });

  describe('getLineBreakpointCache()', () => {
    it('Should return undefined if getLineBreakpointCache is empty.', () => {
      const cache = breakpointService.getLineBreakpointCache();
      expect(cache).toBeDefined();
    });

    it('Should return a set of breakpoints.', () => {
      const cache = breakpointService.getLineBreakpointCache();
      expect(cache).toBeDefined();
    });
  });

  describe('getBreakpointsFor() cache', () => {
    it('Should return undefined if cache is empty.', () => {
      const lines = breakpointService.getBreakpointsFor('test');
      expect(lines.size).toBe(0);
    });

    it('Should return a breakpoint.', () => {
      breakpointService.cacheLineBreakpoint('test', 1, bpId);
      const lines = breakpointService.getBreakpointsFor('test');
      expect(lines.size).toBe(1);
      expect(lines.has(1)).toBe(true);
    });
  });

  describe('reconcileLineBreakpoints()', () => {
    const fakeUri = 'fake/project/path';
    beforeEach(() => {
      vi.spyOn(toolingBreakpoints, 'deleteBreakpoint').mockReturnValue(Effect.succeed(bpId));
      vi.spyOn(toolingBreakpoints, 'createLineBreakpoint').mockReturnValue(Effect.succeed(bpId));
      vi.spyOn(breakpointService, 'getTyperefFor').mockReturnValue('typeref');
    });

    it('Should delete breakpoint if known and not in clientLines.', async () => {
      breakpointService.cacheLineBreakpoint(fakeUri, 1, existingBpId);

      await breakpointService.reconcileLineBreakpoints(session, fakeUri, sessionId, [2, 3]).pipe(Effect.runPromise);
      expect(toolingBreakpoints.deleteBreakpoint).toHaveBeenCalledWith(session, existingBpId);
    });

    it('Should create a breakpoint if typeref is found .', async () => {
      breakpointService.cacheLineBreakpoint(fakeUri, 1, existingBpId);

      await breakpointService.reconcileLineBreakpoints(session, fakeUri, sessionId, [2, 3]).pipe(Effect.runPromise);
      expect(toolingBreakpoints.createLineBreakpoint).toHaveBeenCalledWith(session, sessionId, 'typeref', 2);
      expect(toolingBreakpoints.createLineBreakpoint).toHaveBeenCalledWith(session, sessionId, 'typeref', 3);
    });

    it('Keeps a breakpoint when deletion fails and still creates the next breakpoint', async () => {
      breakpointService.cacheLineBreakpoint(fakeUri, 1, existingBpId);
      vi.mocked(toolingBreakpoints.deleteBreakpoint).mockReturnValueOnce(Effect.fail(deleteError));

      const lines = await breakpointService
        .reconcileLineBreakpoints(session, fakeUri, sessionId, [2])
        .pipe(Effect.runPromise);

      expect(lines).toEqual(new Set([1, 2]));
    });
  });

  describe('reconcileExceptionBreakpoints()', () => {
    beforeEach(() => {
      vi.spyOn(toolingBreakpoints, 'deleteBreakpoint').mockReturnValue(Effect.succeed(bpId));
      vi.spyOn(toolingBreakpoints, 'createExceptionBreakpoint').mockReturnValue(Effect.succeed(bpId));
      (breakpointService as any).exceptionBreakpointCache = {
        get: vi.fn().mockReturnValue(existingBpId),
        set: vi.fn(),
        delete: vi.fn()
      };
    });
    it('Should delete breakpoint if known and never.', async () => {
      await breakpointService
        .reconcileExceptionBreakpoints(session, sessionId, {
          label: 'fakeFake',
          typeref: 'test',
          breakMode: 'never'
        })
        .pipe(Effect.runPromise);
      expect(toolingBreakpoints.deleteBreakpoint).toHaveBeenCalledWith(session, existingBpId);
      expect((breakpointService as any).exceptionBreakpointCache.delete).toHaveBeenCalledWith('test');
      expect((breakpointService as any).exceptionBreakpointCache.set).not.toHaveBeenCalled();
    });

    it('Should create breakpoint if not known and always.', async () => {
      (breakpointService as any).exceptionBreakpointCache.get.mockReturnValue(undefined);
      await breakpointService
        .reconcileExceptionBreakpoints(session, sessionId, {
          label: 'fakeFake',
          typeref: 'test',
          breakMode: 'always'
        })
        .pipe(Effect.runPromise);
      expect(toolingBreakpoints.deleteBreakpoint).not.toHaveBeenCalled();
      expect(toolingBreakpoints.createExceptionBreakpoint).toHaveBeenCalledWith(session, sessionId, 'test');
      expect((breakpointService as any).exceptionBreakpointCache.delete).not.toHaveBeenCalled();
      expect((breakpointService as any).exceptionBreakpointCache.set).toHaveBeenCalledWith('test', bpId);
    });

    it('Propagates the original deletion failure without removing the cached breakpoint', async () => {
      vi.mocked(toolingBreakpoints.deleteBreakpoint).mockReturnValueOnce(Effect.fail(deleteError));

      await expect(
        breakpointService
          .reconcileExceptionBreakpoints(session, sessionId, {
            label: 'fakeFake',
            typeref: 'test',
            breakMode: 'never'
          })
          .pipe(Effect.runPromise)
      ).rejects.toBe(deleteError);
      expect((breakpointService as any).exceptionBreakpointCache.delete).not.toHaveBeenCalled();
    });
  });
});
