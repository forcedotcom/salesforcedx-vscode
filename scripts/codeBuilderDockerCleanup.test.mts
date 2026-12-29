/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FIXTURE_MOUNT_PATH, makeManifest } from '@salesforce/playwright-vscode-ext';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCodeBuilderPhases } from './codeBuilderLocalE2E.mts';
import { gitLocalEnv } from './shared/gitLocalEnv.mts';

const IMAGE = 'alpine:3.22';
const CORE = 'salesforcedx-vscode-core';
const dockerAvailable = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 5000 }).status === 0;
const skipDockerTest = process.platform === 'win32' || (!dockerAvailable && process.env.CI === undefined);

const removeFixture = (fixtureHostDir: string): void => {
  const makeWritable = (path: string): void => {
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
    if (info.isSymbolicLink()) return;
    const directory = info.isDirectory();
    chmodSync(path, (info.mode & 0o777) | (directory ? 0o700 : 0o600));
    if (directory) for (const child of readdirSync(path)) makeWritable(join(path, child));
  };
  try {
    makeWritable(fixtureHostDir);
    rmSync(fixtureHostDir, { recursive: true, force: true });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM'))) {
      throw error;
    }
    execFileSync('docker', [
      'run',
      '--rm',
      '--platform',
      'linux/amd64',
      '--user',
      'root',
      '--mount',
      `type=bind,source=${dirname(fixtureHostDir)},target=/fixture`,
      IMAGE,
      'rm',
      '-rf',
      '--',
      `/fixture/${basename(fixtureHostDir)}`
    ]);
  }
};

describe('Code Builder Docker cleanup', () => {
  it.skipIf(skipDockerTest)(
    'resets root-owned org state from a bind mount before boot on macOS and Linux',
    async () => {
      const fixtureHostDir = mkdtempSync(join(tmpdir(), 'cb-docker-cleanup-'));
      const orgStatePaths = ['.sf', '.sfdx'].map(dir => join(fixtureHostDir, dir));
      const mount = `type=bind,source=${fixtureHostDir},target=${FIXTURE_MOUNT_PATH}`;
      try {
        mkdirSync(join(fixtureHostDir, 'force-app'), { recursive: true });
        mkdirSync(join(fixtureHostDir, 'scripts'), { recursive: true });
        writeFileSync(join(fixtureHostDir, 'fixture.txt'), 'keep');
        const gitOptions = { env: { ...process.env, ...gitLocalEnv } };
        execFileSync('git', ['init', '--quiet', fixtureHostDir], gitOptions);
        execFileSync('git', ['-C', fixtureHostDir, 'add', 'fixture.txt'], gitOptions);
        execFileSync('docker', [
          'run',
          '--rm',
          '--platform',
          'linux/amd64',
          '--mount',
          mount,
          IMAGE,
          'sh',
          '-ec',
          [
            `mkdir -p ${FIXTURE_MOUNT_PATH}/.sf/private ${FIXTURE_MOUNT_PATH}/.sfdx/private`,
            `touch ${FIXTURE_MOUNT_PATH}/.sf/private/config.json ${FIXTURE_MOUNT_PATH}/.sfdx/private/config.json`,
            `chmod 000 ${FIXTURE_MOUNT_PATH}/.sf/private ${FIXTURE_MOUNT_PATH}/.sfdx/private ${FIXTURE_MOUNT_PATH}/.sf ${FIXTURE_MOUNT_PATH}/.sfdx`
          ].join('\n')
        ]);

        const result = await runCodeBuilderPhases(
          { only: [CORE], grep: 'cleanup probe', debug: false, teardown: true },
          {
            image: IMAGE,
            prepare: () => Promise.resolve([]),
            prepareBootAuth: () =>
              Promise.resolve({
                bootEnv: { instanceUrl: 'https://example.com', accessToken: 'unused' },
                authExtraOrgs: () => {}
              }),
            fixtureHostDir,
            io: {
              listSuite: ({ phase }) => ({
                output: phase.name === 'dx-project' ? 'Total: 1 test in 1 file' : 'Total: 0 tests in 0 files'
              }),
              removeStaleContainer: () => {},
              boot: ({ name, imageRef, publishedPort, url }) =>
                Promise.resolve({
                  name,
                  imageRef,
                  publishedPort,
                  publishedUrl: url ?? `http://localhost:${publishedPort}`,
                  mounts: []
                }),
              makeMountsWritable: () => {},
              seed: () => {},
              swap: () =>
                makeManifest([
                  { id: `salesforce.${CORE}`, version: 'test', pkgJsonDigest: 'test', bundleDigest: 'test' }
                ]),
              restartAndVerify: () => Promise.resolve(),
              runSuite: () => true,
              clearDxOrgState: () => {},
              teardown: () => {}
            }
          }
        );

        expect(result).toBe(0);
        expect(orgStatePaths.map(existsSync)).toEqual([false, false]);
        expect(existsSync(join(fixtureHostDir, 'fixture.txt'))).toBe(true);
      } finally {
        removeFixture(fixtureHostDir);
      }
    },
    60_000
  );
});
