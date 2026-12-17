/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { buildSync } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

it('resolves relative browser paths to an absolute root where ancestor searches terminate', () => {
  const browserModule = { exports: {} };
  const browserGlobal = { module: browserModule };
  const bundle = buildSync({
    stdin: {
      contents: `
        import importedProcess from 'process';
        import path from 'path-browserify';
        export const cwd = process.cwd();
        export const importedCwd = importedProcess.cwd();
        export const project = path.resolve('project');
        export const parent = path.resolve(cwd, '..');
        export const grandparent = path.resolve(parent, '..');
      `,
      resolveDir: __dirname
    },
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    write: false,
    inject: [fileURLToPath(new URL('../bundling/process-global.js', pathToFileURL(__filename)))],
    alias: { process: fileURLToPath(new URL('../bundling/process-polyfill.js', pathToFileURL(__filename))) }
  });

  runInNewContext(bundle.outputFiles[0].text, browserGlobal);

  expect(browserModule.exports).toEqual({
    cwd: '/',
    importedCwd: '/',
    project: '/project',
    parent: '/',
    grandparent: '/'
  });
  expect(browserGlobal).not.toHaveProperty('process');
  expect(runInNewContext('typeof process', browserGlobal)).toBe('undefined');
});
