/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';

describe('browser Message.localize', () => {
  const context = createContext();

  beforeAll(async () => {
    const { outputFiles } = await build({
      entryPoints: ['./dist/web/index.mjs'],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      globalName: 'i18n',
      write: false
    });
    runInContext(outputFiles[0].text, context);
    runInContext("const message = new i18n.Message({ text: '%s', json: '%j' });", context);
  });

  it('inspects objects passed to %s', () => {
    expect(runInContext("message.localize('text', { a: 1 })", context)).toBe('{ a: 1 }');
  });

  it('reports circular references passed to %j', () => {
    expect(
      runInContext("const circular = {}; circular.self = circular; message.localize('json', circular)", context)
    ).toBe('[Circular]');
  });

  it('propagates non-circular serialization errors from %j', () => {
    expect(() => {
      runInContext("message.localize('json', { id: 1n })", context);
    }).toThrow(expect.objectContaining({ name: 'TypeError' }));
  });
});
