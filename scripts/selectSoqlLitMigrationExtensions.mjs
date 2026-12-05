#!/usr/bin/env node
import { mkdir, readdir, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { root } from './selectedExtensions.mjs';

const selectedExtensionsDir = path.join(root, '.vscode', 'selected-extensions');
const migrationExtensionsDir = path.join(root, '.vscode', 'soql-lit-migration-extensions');
const requiredExtensions = ['salesforcedx-vscode-core', 'salesforcedx-vscode-services', 'salesforcedx-vscode-org'];
const staging = `${selectedExtensionsDir}-${process.pid}`;
const migrationExtensionName = (await readdir(migrationExtensionsDir)).find(name =>
  name.startsWith('salesforce.salesforcedx-vscode-soql-')
);
if (!migrationExtensionName) {
  throw new Error('The SOQL Lit Migration VSIX is not installed. Run the Install SOQL Lit Migration task first.');
}
const migrationExtension = path.join(migrationExtensionsDir, migrationExtensionName);

await rm(selectedExtensionsDir, { recursive: true, force: true });
await mkdir(staging);
try {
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

console.log('Launching SOQL Lit Migration with Core, Services, Org, and the packaged migration extension.');
