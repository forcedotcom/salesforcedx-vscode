/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
// eslint-disable-next-line no-restricted-imports -- Standalone Node consumer projects; no VS Code host.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [, , tarball, directory] = process.argv;
assert(tarball && directory, 'Pass the Services tarball and a new probe directory');

const probes = [
  {
    name: 'stable',
    commit: '35ad14db34f6cd3f55738ea1584b9ef38832b4d1',
    dependencies: ['effect@3.22.4'],
    module: 'commonjs',
    moduleResolution: 'node',
    apiImport: "import type { SalesforceVSCodeServicesApi } from '@salesforce/vscode-services';",
    tracing:
      /const sdkLayer = api\.services\.SdkLayerFor\(context\);\s+extensionTracingRuntime = ManagedRuntime\.make\(sdkLayer\);/,
    tracingUse: (
      code: string
    ) => `export const probe = (api: SalesforceVSCodeServicesApi, context: vscode.ExtensionContext) => {
      let extensionTracingRuntime: ManagedRuntime.ManagedRuntime<never, never>;
      ${code}
      return extensionTracingRuntime;
    };`,
    runtime: `import assert from 'node:assert/strict';
import { ICONS } from '@salesforce/vscode-services';
assert.equal(ICONS.SF_DEFAULT_ORG, '$(sf-org-leaf)');`
  },
  {
    name: 'migrated',
    commit: '78d6bd9864f00567260e5b489feca1499a245f20',
    dependencies: ['effect@4.2.0', '@effect/opentelemetry@4.2.0'],
    module: 'esnext',
    moduleResolution: 'bundler',
    apiImport: "import type { SalesforceVSCodeServicesApiV2, SdkLayerConfig } from '@salesforce/vscode-services/v2';",
    tracing: /const makeSdkRuntime = \([\s\S]*?\n  \);/,
    tracingUse: (code: string) => `export ${code}`,
    runtime: `import assert from 'node:assert/strict';
import { ApexLogBodyFetchError, ApexTestService } from '@salesforce/vscode-services/v2';
assert.equal(new ApexLogBodyFetchError({ message: 'probe' })._tag, 'ApexLogBodyFetchError');
assert.equal(ApexTestService.key, '@salesforce/vscode-services/v2/ApexTestService');`
  }
];

const npm = (args: readonly string[]) => (path: string) =>
  execFileSync('npm', ['--prefix', path, ...args], { stdio: 'inherit' });
const NpmLock = Schema.Struct({
  packages: Schema.Record(
    Schema.String,
    Schema.Struct({ resolved: Schema.optionalKey(Schema.String), version: Schema.optionalKey(Schema.String) })
  )
});
const parseLock = Schema.decodeUnknownSync(Schema.fromJsonString(NpmLock));

await Promise.all(
  probes.map(async probe => {
    const path = resolve(directory, probe.name);
    mkdirSync(path, { recursive: true });
    const upstream = `https://raw.githubusercontent.com/forcedotcom/apex-language-support/${probe.commit}/packages/apex-lsp-vscode-extension/src`;
    const source = async (name: string) => {
      const response = await fetch(`${upstream}/${name}`);
      assert(response.ok, `${name}: HTTP ${response.status}`);
      return response.text();
    };
    const [adapter, tracing] = await Promise.all([
      source('services/salesforce-services-extension.ts'),
      source('observability/extensionTracing.ts')
    ]);
    const tracingCode = tracing.match(probe.tracing)?.[0];
    assert(tracingCode, `Apex ${probe.commit} tracing call site not found`);

    writeFileSync(join(path, 'salesforce-services-extension.ts'), adapter);
    writeFileSync(
      join(path, 'tracing.ts'),
      `${probe.apiImport}\nimport { ${probe.name === 'migrated' ? 'Layer, ' : ''}ManagedRuntime } from 'effect';\nimport type * as vscode from 'vscode';\n${probe.tracingUse(tracingCode)}\n`
    );
    writeFileSync(join(path, 'runtime.mjs'), probe.runtime);
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name: `apex-${probe.name}-probe`, private: true }));

    npm([
      'install',
      '--registry=https://registry.npmjs.org/',
      '--prefer-online',
      '--strict-peer-deps',
      '--cache',
      join(path, 'npm-cache'),
      resolve(tarball),
      ...probe.dependencies,
      '@opentelemetry/api@1.10.0',
      '@types/node@20.19.43',
      '@types/vscode@1.146.0',
      'typescript@5.9.3'
    ])(path);
    const lock = parseLock(readFileSync(join(path, 'package-lock.json'), 'utf8'));
    const services = 'node_modules/@salesforce/vscode-services';
    assert.equal(lock.packages[services].version, '68.19.8');
    for (const [name, artifact] of Object.entries(lock.packages)) {
      if (name !== '' && name !== services) assert(artifact.resolved?.startsWith('https://registry.npmjs.org/'), name);
    }
    execFileSync(
      process.execPath,
      [
        join(path, 'node_modules/typescript/bin/tsc'),
        '--noEmit',
        '--strict',
        '--skipLibCheck',
        'false',
        '--esModuleInterop',
        '--resolveJsonModule',
        '--types',
        'node,vscode',
        '--typeRoots',
        join(path, 'node_modules/@types'),
        '--module',
        probe.module,
        '--moduleResolution',
        probe.moduleResolution,
        '--target',
        'es2022',
        join(path, 'salesforce-services-extension.ts'),
        join(path, 'tracing.ts')
      ],
      { stdio: 'inherit' }
    );
    execFileSync(process.execPath, [join(path, 'runtime.mjs')], { stdio: 'inherit' });
    console.log(`PASS Apex ${probe.name} ${probe.commit}: strict types and runtime exports`);
  })
);
