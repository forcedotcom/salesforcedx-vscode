/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ts from 'typescript/lib/tsserverlibrary.js';
import init from '../../src/plugin.js';
import { controllerFile, makeSession } from '../sessionHarness.js';

const paths = [
  { name: 'Aura signature on', enabled: true, aura: true, checker: false },
  { name: 'Aura signature off', enabled: false, aura: true, checker: false },
  { name: 'unrelated fallback on', enabled: true, aura: false, checker: false },
  { name: 'unrelated fallback off', enabled: false, aura: false, checker: false },
  { name: 'Aura callee checker on', enabled: true, aura: true, checker: true }
];

describe('TypeScript synchronous signature exception identity', () => {
  it.each(
    paths.flatMap(path => [
      { ...path, exceptionName: 'OperationCanceledException', exception: () => new ts.OperationCanceledException() },
      { ...path, exceptionName: 'SDK Error', exception: () => new Error('injected TypeScript SDK exception') }
    ])
  )('$name preserves the exact $exceptionName object', ({ enabled, aura, checker, exception: makeException }) => {
    const injectedServices: ts.LanguageService[] = [];
    const file = aura ? controllerFile : '/workspace/plain.js';
    const text = aura ? '({ run: function(component) { component.getGlobalId( ); } });' : 'String( );';
    const session = makeSession({
      enabled,
      files: new Map([[file, text]]),
      factory: modules => {
        const plugin = init(modules);
        return {
          ...plugin,
          create: info => {
            injectedServices.push(info.languageService);
            return plugin.create(info);
          }
        };
      }
    });
    const external = injectedServices[0];
    assert(external);
    const exception = makeException();
    const cancel = vi.fn((): never => {
      throw exception;
    });
    try {
      if (!aura) session.open(file);
      if (checker) {
        const getProgram = external.getProgram.bind(external);
        vi.spyOn(external, 'getProgram').mockImplementation(() => {
          const program = getProgram();
          assert(program);
          vi.spyOn(program.getTypeChecker(), 'getTypeAtLocation').mockImplementation(cancel);
          return program;
        });
      } else {
        vi.spyOn(external, 'getSignatureHelpItems').mockImplementation(cancel);
      }
      const invoke = vi.fn(() => session.service.getSignatureHelpItems(file, text.indexOf('( );') + 1, undefined));
      expect(invoke).toThrow();
      expect(invoke.mock.results[0]?.value).toBe(exception);
      expect(cancel).toHaveBeenCalledOnce();
      expect(session.files.get(file)).toBe(text);
    } finally {
      vi.restoreAllMocks();
      session.close();
    }
  });
});
