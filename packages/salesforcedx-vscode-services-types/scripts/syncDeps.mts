/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

type PackageJson = {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: {
    vscode?: string;
    node?: string;
  };
};

/** Syncs dependency versions from parent package to types package */
const parentPkgPath = path.join(import.meta.dirname, '..', '..', 'salesforcedx-vscode-services', 'package.json');
const typesPkgPath = path.join(import.meta.dirname, '..', 'package.json');

const parentPkg: PackageJson = JSON.parse(fs.readFileSync(parentPkgPath, 'utf8'));
const typesPkg: PackageJson = JSON.parse(fs.readFileSync(typesPkgPath, 'utf8'));

// Dependencies to sync (these are needed for type resolution)
const depsToSync = [
  '@azure/monitor-opentelemetry-exporter',
  '@effect/opentelemetry',
  '@opentelemetry/api',
  '@opentelemetry/core',
  '@opentelemetry/exporter-trace-otlp-http',
  '@opentelemetry/sdk-logs',
  '@opentelemetry/sdk-metrics',
  '@opentelemetry/sdk-trace-base',
  '@opentelemetry/sdk-trace-node',
  '@opentelemetry/sdk-trace-web',
  '@salesforce/core',
  '@salesforce/source-deploy-retrieve',
  '@salesforce/source-tracking',
  'effect',
  'jsforce',
  'vscode-uri'
];

// Sync versions
typesPkg.dependencies = typesPkg.dependencies || {};
depsToSync.forEach(dep => {
  if (parentPkg.dependencies?.[dep]) {
    typesPkg.dependencies![dep] = parentPkg.dependencies[dep];
  }
});

// Add @types/vscode from parent's engines
if (parentPkg.engines?.vscode) {
  const vscodeVersion = parentPkg.engines.vscode.replace('^', '');
  typesPkg.dependencies['@types/vscode'] = `^${vscodeVersion}`;
}

// CI supplies the version of the Services VSIX being published. This can differ from the
// checked-out manifest when a Marketplace prerelease is assembled from a nightly source ref.
typesPkg.version = process.env.TYPES_PACKAGE_VERSION || parentPkg.version;

const temporaryTypesPkgPath = `${typesPkgPath}.${process.pid}.tmp`;
fs.writeFileSync(temporaryTypesPkgPath, `${JSON.stringify(typesPkg, null, 2)}\n`, 'utf8');
fs.renameSync(temporaryTypesPkgPath, typesPkgPath);
console.log('Synced dependencies and version from parent package');
