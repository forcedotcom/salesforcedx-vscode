/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const servicesTypes = path.resolve(import.meta.dirname, '..');
const root = path.resolve(servicesTypes, '..', '..');
const helper = '@salesforce/vscode-services-effect-v3';
const pnpm = process.env.npm_execpath ?? (process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');

const runPnpm = (...args: string[]) =>
  execFileSync(pnpm, args, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32' && !process.env.npm_execpath,
    maxBuffer: 10 * 1024 * 1024
  });

/** Keep the V3 peer tree inside the bundled dependency, away from /v2's ordinary Effect dependency. */
export const packTypes = (destination: string) => {
  const staging = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'services-types-pack-'));
  try {
    for (const entry of ['package.json', 'out', 'types', 'LICENSE.txt', 'README.md']) {
      fs.cpSync(path.join(servicesTypes, entry), path.join(staging, entry), { recursive: true });
    }
    // Include every platform's optional dependencies so clean consumer locks work across OSes.
    runPnpm(
      '--filter',
      helper,
      'deploy',
      path.join(staging, 'node_modules', helper),
      '--legacy',
      '--prod',
      '--node-linker',
      'hoisted',
      '--cpu',
      'arm,arm64,x64',
      '--os',
      'darwin,linux,win32',
      '--libc',
      'glibc,musl'
    );
    return runPnpm(
      '--dir',
      staging,
      '--config.node-linker=hoisted',
      'pack',
      '--pack-destination',
      path.resolve(destination),
      '--json'
    );
  } finally {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
};

if (import.meta.main) {
  const destination = process.argv[2];
  if (destination) packTypes(destination);
  else {
    console.error('Usage: pnpm pack:types <destination>');
    process.exitCode = 1;
  }
}
