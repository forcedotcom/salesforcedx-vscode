#!/usr/bin/env node
import { lstat, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { root } from './selectedExtensions.mjs';

const selectedExtensionsDir = path.join(root, '.vscode', 'selected-extensions');
const sourceExtension = path.join(root, 'packages', 'salesforcedx-vscode-soql');
const migrationExtension = path.join(root, '.vscode', 'soql-lit-migration-extension');
const requiredExtensions = ['salesforcedx-vscode-core', 'salesforcedx-vscode-services', 'salesforcedx-vscode-org'];
const staging = `${selectedExtensionsDir}-${process.pid}`;
const manifest = JSON.parse(await readFile(path.join(sourceExtension, 'package.json'), 'utf8'));
manifest.main = 'dist-migration/index.mjs';
manifest.browser = 'dist-migration/web/index.js';
manifest.extensionDependencies = [];

await rm(selectedExtensionsDir, { recursive: true, force: true });
await rm(migrationExtension, { recursive: true, force: true });
await mkdir(staging);
await mkdir(migrationExtension);
try {
  for (const entry of await readdir(sourceExtension)) {
    if (entry === 'package.json') continue;
    const sourceEntry = path.join(sourceExtension, entry);
    await symlink(
      sourceEntry,
      path.join(migrationExtension, entry),
      process.platform === 'win32' && (await lstat(sourceEntry)).isDirectory() ? 'junction' : undefined
    );
  }
  await writeFile(path.join(migrationExtension, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const extension of requiredExtensions) {
    await symlink(
      path.join(root, 'packages', extension),
      path.join(staging, `salesforce.${extension}`),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
  }
  await symlink(
    migrationExtension,
    path.join(staging, 'salesforce.salesforcedx-vscode-soql'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  await rename(staging, selectedExtensionsDir);
} finally {
  await rm(staging, { recursive: true, force: true });
}

console.log('Launching SOQL Lit Migration with Core, Services, Org, and a generated migration manifest.');
