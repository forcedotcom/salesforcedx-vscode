/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { build } from 'esbuild';
import { nodeConfig } from '../../scripts/bundling/node.mjs';

const esmConfig = {
  entryPoints: ['./dist/ts-esm/src/index.js'],
  bundle: true,
  format: 'esm',
  outExtension: { '.js': '.mjs' },
  minify: nodeConfig.minify,
  sourcemap: false
};

await build({
  ...nodeConfig,
  ...esmConfig,
  supported: { ...nodeConfig.supported, 'dynamic-import': true },
  outdir: './dist/esm'
});

// Keep the formatter's Node shims inside the browser artifact so consumers can bundle it directly.
await build({
  ...esmConfig,
  platform: 'browser',
  outdir: './dist/web',
  alias: { 'node:util': './scripts/formatBrowser.mjs' },
  define: { 'process.env.ESBUILD_PLATFORM': "'web'" },
  inject: ['../../scripts/bundling/process-global.js']
});
