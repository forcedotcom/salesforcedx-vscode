/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
// eslint-disable-next-line no-restricted-imports -- Node-only tarball staging; no VS Code host.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import manifest from '../package.json' with { type: 'json' };

const destination = process.argv[2];
assert(destination, 'Pass a new package staging directory');
const services = join(import.meta.dirname, '..');
const apex = join(services, '../salesforcedx-apex');
const require = createRequire(import.meta.url);
assert.equal(manifest.name, '@salesforce/vscode-services');
assert(!Object.hasOwn(manifest.dependencies, '@salesforce/vscode-services-effect-v3'));

mkdirSync(destination);
cpSync(join(services, 'out'), join(destination, 'out'), { recursive: true });
cpSync(join(services, 'README.md'), join(destination, 'README.md'));
cpSync(join(services, '../../LICENSE.txt'), join(destination, 'LICENSE.txt'));

const v2 = join(destination, 'out/v2');
for (const { name, inlines } of [
  { name: 'packedApexApi', inlines: [] },
  { name: 'packedTemplateTypes', inlines: ['--external-inlines', '@salesforce/templates'] }
]) {
  execFileSync(
    process.execPath,
    [
      require.resolve('dts-bundle-generator/dist/bin/dts-bundle-generator.js'),
      '--project',
      join(services, 'v2/tsconfig.json'),
      '--export-referenced-types',
      'false',
      '--out-file',
      join(v2, `${name}.d.mts`),
      ...inlines,
      '--',
      join(services, `v2/${name}.d.ts`)
    ],
    { stdio: 'inherit' }
  );
}

// Use the unchanged JavaScript defining ApexLogBodyFetchError, not the Apex operations.
cpSync(join(apex, 'out/src/effect/schema/errors.js'), join(v2, 'packedApexApi.mjs'));
cpSync(join(apex, 'out/src/effect/schema/errors.js.map'), join(v2, 'errors.js.map'));

// Relink only the packed entry point; VSIX and workspace JavaScript are untouched.
for (const name of ['index.js', 'index.d.ts', 'apexLogService.d.ts', 'apexTestService.d.ts', 'templateService.d.ts']) {
  const file = join(v2, name);
  const text = readFileSync(file, 'utf8');
  const relinked = text
    .replaceAll(/'@salesforce\/apex-node(?:\/effect)?'/g, "'./packedApexApi.mjs'")
    .replaceAll("'@salesforce/templates'", "'./packedTemplateTypes.mjs'");
  assert.notEqual(text, relinked, `Expected a dependency to relink in ${name}`);
  writeFileSync(file, relinked);
}

const dependencies = Object.fromEntries(
  Object.entries(manifest.dependencies).filter(
    ([name]) =>
      name !== '@salesforce/apex-node' &&
      name !== '@salesforce/templates' &&
      name !== '@azure/monitor-opentelemetry-exporter' &&
      !name.startsWith('@opentelemetry/')
  )
);
writeFileSync(
  join(destination, 'package.json'),
  `${JSON.stringify(
    {
      name: manifest.name,
      description: manifest.description,
      version: '68.19.8',
      author: manifest.author,
      license: manifest.license,
      repository: manifest.repository,
      bugs: manifest.bugs,
      homepage: manifest.homepage,
      main: manifest.main,
      types: manifest.types,
      exports: manifest.exports,
      files: manifest.files,
      publishConfig: manifest.publishConfig,
      engines: manifest.engines,
      dependencies: {
        ...dependencies,
        '@effect/opentelemetry': '4.1.4',
        '@opentelemetry/resources': '2.12.0',
        '@salesforce/types': '1.9.0',
        'effect-v3': 'npm:effect@3.22.4'
      }
    },
    undefined,
    2
  )}\n`,
  'utf8'
);
