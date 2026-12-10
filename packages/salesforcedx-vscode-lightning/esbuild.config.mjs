/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { nodeConfig, nodeEsmConfig } from '../../scripts/bundling/node.mjs';
import { commonConfigBrowser } from '../../scripts/bundling/web.mjs';
import { build } from 'esbuild';
import { cp, mkdir, writeFile } from 'node:fs/promises';

const node = await build({
  ...nodeEsmConfig,
  entryPoints: ['src/index.ts'],
  outdir: 'dist',
  metafile: true
});
const web = await build({
  ...commonConfigBrowser,
  external: ['vscode'],
  entryPoints: ['src/index.ts'],
  outdir: 'dist/web',
  metafile: true
});
await Promise.all([
  writeFile('dist/node-metafile.json', JSON.stringify(node.metafile)),
  writeFile('dist/web-metafile.json', JSON.stringify(web.metafile))
]);
await Promise.all([
  build({
    ...nodeConfig,
    external: [],
    mainFields: ['module', 'main'],
    entryPoints: ['../salesforcedx-aura-language-server/out/src/server.js'],
    outfile: 'dist/auraServer.js'
  }),
  build({
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    mainFields: ['browser', 'module', 'main'],
    external: [],
    // The Aura worker uses Lightning LSP common and localized diagnostic messages.
    alias: {
      'node:path': commonConfigBrowser.alias['node:path'],
      'node:util': commonConfigBrowser.alias['node:util']
    },
    entryPoints: ['../salesforcedx-aura-language-server/out/src/browser.js'],
    outfile: 'dist/web/auraServer.js'
  })
]);
await mkdir('dist/resources/typings', { recursive: true });
await cp('src/resources/typings/aura.d.ts', 'dist/resources/typings/aura.d.ts');
await cp('src/resources/typings/auraGlobals.d.ts', 'dist/resources/typings/auraGlobals.d.ts');
