/*
 * Copyright (c) 2025, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { build } from 'esbuild';
import copy from 'esbuild-plugin-copy';
import { createRequire } from 'node:module';
import { nodeConfig, nodeEsmConfig } from '../../scripts/bundling/node.mjs';
import { commonConfigBrowser } from '../../scripts/bundling/web.mjs';

const require = createRequire(import.meta.url);
const isLitMigration = process.argv.includes('--lit-migration');
const soqlBuilderUiSource = isLitMigration ? './src/soql-builder-ui/dist-lit/**' : './src/soql-builder-ui/dist/**';
// dist-migration keeps the lit-migration bundle from colliding with vscode:bundle's dist/ output
// so the two wireit tasks never fight over the same declared output path.
const distDir = isLitMigration ? './dist-migration' : './dist';

const commonConfig = {
  external: ['vscode']
};

// Desktop extension bundle
await build({
  ...nodeEsmConfig,
  ...commonConfig,
  define: { ...nodeEsmConfig.define, __SOQL_LIT_MIGRATION__: JSON.stringify(isLitMigration) },
  entryPoints: ['./out/src/index.js'],
  outfile: `${distDir}/index.mjs`,
  plugins: [
    copy({
      assets: {
        from: [soqlBuilderUiSource],
        to: ['./soql-builder-ui']
      }
    }),
    copy({
      assets: {
        from: ['./src/soql-data-view/**'],
        to: ['./soql-data-view']
      }
    })
  ]
});

// Desktop language server bundle
await build({
  ...nodeConfig,
  ...commonConfig,
  define: { ...nodeConfig.define, __SOQL_LIT_MIGRATION__: JSON.stringify(isLitMigration) },
  entryPoints: [require.resolve('@salesforce/soql-language-server/server')],
  outfile: `${distDir}/server.js`
});

// Web extension bundle
// Alias vscode-languageclient/node -> /browser so the LSP client works in a web worker context
await build({
  ...commonConfigBrowser,
  alias: {
    ...commonConfigBrowser.alias,
    'vscode-languageclient/node': 'vscode-languageclient/browser'
  },
  entryPoints: ['./out/src/index.js'],
  outfile: `${distDir}/web/index.js`
});

// Web language server worker bundle
await build({
  ...commonConfigBrowser,
  format: 'iife', // Workers run as plain browser scripts — no module system, no `exports`
  entryPoints: [require.resolve('@salesforce/soql-language-server/serverWorker')],
  outfile: `${distDir}/serverWorker.js`
});
