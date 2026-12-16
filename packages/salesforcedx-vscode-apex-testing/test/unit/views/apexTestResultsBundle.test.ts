/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { runInContext } from 'node:vm';

it('registers the coverage cells and threshold controls after tree shaking', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/results.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only' });
  try {
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    expect(dom.window.customElements.get('apex-test-coverage')).toBeDefined();
    expect(dom.window.customElements.get('apex-test-column-help')).toBeDefined();
  } finally {
    dom.window.close();
  }
});
