/*
 * Copyright (c) 2025, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { build } from 'esbuild';
import { nodeEsmConfig } from '../../scripts/bundling/node.mjs';
import { commonConfigBrowser } from '../../scripts/bundling/web.mjs';
import { assertWebSafe } from '../../scripts/bundling/assert-web-safe.mjs';
import { writeFile } from 'fs/promises';

// Desktop build (Node.js environment)
const nodeBuild = await build({
  ...nodeEsmConfig,
  entryPoints: ['./out/src/index.js'],
  outdir: './dist',
  plugins: nodeEsmConfig.plugins ?? [],
  metafile: true
});

// Browser build (browser environment)
const browserBuild = await build({
  ...commonConfigBrowser,
  external: ['vscode'],
  entryPoints: ['./out/src/index.js'],
  outdir: './dist/web',
  plugins: [],
  metafile: true
});

await writeFile('dist/node-metafile.json', JSON.stringify(nodeBuild.metafile, null, 2));
await writeFile('dist/browser-metafile.json', JSON.stringify(browserBuild.metafile, null, 2));

await build({
  entryPoints: ['./out/src/views/webview/results.js'],
  outfile: './dist/webviews/apex-test-results.js',
  platform: 'browser',
  bundle: true,
  minify: commonConfigBrowser.minify
});

// Anti-regression: fail the bundle if the web closure leaks a non-allowlisted node builtin.
await assertWebSafe('dist/browser-metafile.json');
