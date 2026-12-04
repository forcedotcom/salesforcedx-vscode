/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// vscode:bundle:migration writes to dist-migration/ (not dist/) so its wireit output never collides
// with vscode:bundle's dist/ output. package.json's main/browser fields are static and shared by every
// `vsce package` invocation, so they're swapped to dist-migration/ paths here for just this packaging
// run, then restored, rather than baked in permanently.
const packageJsonPath = fileURLToPath(new URL('../package.json', import.meta.url));
const original = readFileSync(packageJsonPath, 'utf8');
const manifest = JSON.parse(original);
manifest.main = 'dist-migration/index.mjs';
manifest.browser = 'dist-migration/web/index.js';
// The migration launch supplies Services, Core, and Org as development extensions. Do not have VS Code install a
// Marketplace Services extension into that isolated host, where it would compete with the local development copy.
manifest.extensionDependencies = [];
writeFileSync(packageJsonPath, `${JSON.stringify(manifest, null, 2)}\n`);

try {
  execFileSync(
    fileURLToPath(new URL('../../../node_modules/.bin/vsce', import.meta.url)),
    [
      'package',
      '--allow-package-all-secrets',
      '--no-dependencies',
      '--out',
      'salesforcedx-vscode-soql-lit-migration.vsix'
    ],
    { stdio: 'inherit' }
  );
} finally {
  writeFileSync(packageJsonPath, original);
}
