/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FIXTURE_MOUNT_PATH, makeManifest, type ContainerHandle } from '@salesforce/playwright-vscode-ext';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCodeBuilderPhases } from './codeBuilderLocalE2E.mts';

const CORE = 'salesforcedx-vscode-core';
const METADATA = 'salesforcedx-vscode-metadata';
const APEX_LOG = 'salesforcedx-vscode-apex-log';
const APEX_TESTING = 'salesforcedx-vscode-apex-testing';
const NOPROJECT_MOUNT = '/home/codebuilder/noproject-workspace';
const MULTIPACKAGE_MOUNT = '/home/codebuilder/multipackage-workspace';
const bootEnv = { instanceUrl: 'https://example.com', accessToken: 'test-token' };
const vsixPaths = ['core.vsix', 'metadata.vsix', 'apex-log.vsix', 'apex-testing.vsix'];
const listMatch = { output: 'Listing tests:\nTotal: 1 test in 1 file' };
const listNoMatch = { output: 'Listing tests:\nTotal: 0 tests in 0 files' };

type PhaseIo = NonNullable<Parameters<typeof runCodeBuilderPhases>[1]['io']>;
const manifestFor = (packages: string[]) =>
  makeManifest(
    packages.map(pkg => ({ id: `salesforce.${pkg}`, version: '1.0.0', pkgJsonDigest: 'test', bundleDigest: 'test' }))
  );

describe('Code Builder phase execution', () => {
  let fixtureHostDir: string;
  const events: string[] = [];
  const handles: ContainerHandle[] = [];
  const prepare = vi.fn<Parameters<typeof runCodeBuilderPhases>[1]['prepare']>();
  const authExtraOrgs = vi.fn();
  const prepareBootAuth = vi.fn<Parameters<typeof runCodeBuilderPhases>[1]['prepareBootAuth']>();

  const runSuite: PhaseIo['runSuite'] = ({ pkg, phase }) => {
    events.push(`specs ${pkg} [${phase.name}]`);
    return true;
  };
  const boot: PhaseIo['boot'] = ({ name, imageRef, publishedPort, url, mounts = [], bootEnv: auth }) => {
    events.push(auth ? 'boot with org' : 'boot without org');
    const handle = { name, imageRef, publishedPort, publishedUrl: url ?? `http://localhost:${publishedPort}`, mounts };
    handles.push(handle);
    return Promise.resolve(handle);
  };

  const io = {
    listSuite: vi.fn<PhaseIo['listSuite']>(),
    runSuite: vi.fn(runSuite),
    removeStaleContainer: vi.fn(),
    boot: vi.fn(boot),
    makeMountsWritable: vi.fn(),
    seed: vi.fn<PhaseIo['seed']>((_handle, fixturePath) => {
      events.push(`seed ${fixturePath ?? 'no-folder'}`);
    }),
    swap: vi.fn<PhaseIo['swap']>(() => {
      events.push('swap');
      return manifestFor([CORE, METADATA, APEX_LOG, APEX_TESTING]);
    }),
    restartAndVerify: vi.fn<PhaseIo['restartAndVerify']>(() => {
      events.push('restart and verify');
      return Promise.resolve();
    }),
    teardown: vi.fn<PhaseIo['teardown']>(() => {
      events.push('teardown');
    }),
    recentLogs: vi.fn()
  } satisfies PhaseIo;

  const execute = (opts: Pick<Parameters<typeof runCodeBuilderPhases>[0], 'only' | 'grep'> & { teardown?: boolean }) =>
    runCodeBuilderPhases(
      { teardown: true, debug: false, ...opts },
      { image: 'codebuilder:test', prepare, prepareBootAuth, fixtureHostDir, io }
    );

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fixtureHostDir = mkdtempSync(join(tmpdir(), 'cb-phases-'));
    events.length = 0;
    handles.length = 0;
    prepare.mockResolvedValue(vsixPaths);
    prepareBootAuth.mockResolvedValue({ bootEnv, authExtraOrgs });
    io.listSuite.mockReturnValue(listMatch);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(fixtureHostDir, { recursive: true, force: true });
  });

  it('does not prepare or boot when grep matches no selected suite', async () => {
    io.listSuite.mockReturnValue(listNoMatch);
    const grep = 'unmatched title|another title';
    await expect(execute({ only: [METADATA], grep })).resolves.toBe(1);

    expect(io.listSuite.mock.calls.map(([{ pkg, phase, env }]) => [phase.script, pkg, env.CB_GREP])).toEqual([
      ['test:container', METADATA, grep],
      ['test:container:noproject', METADATA, grep],
      ['test:container:nofolder', METADATA, grep]
    ]);
    expect(prepare).not.toHaveBeenCalled();
    expect(prepareBootAuth).not.toHaveBeenCalled();
    expect(io.boot).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(`--grep ${grep} matched no container test in any phase.`);
  });

  it.each([
    { output: '', failure: 'spawnSync npm ENOENT' },
    { ...listMatch, failure: 'spawnSync npm ETIMEDOUT' },
    { output: 'Error: Cannot import config\nError: No tests found', failure: 'npm exited with 1' }
  ])('reports a listing failure before preparing or booting: $failure $output', async listing => {
    io.listSuite.mockReturnValue(listing);
    await expect(execute({ only: [METADATA], grep: 'selected tests' })).rejects.toThrow(
      `Could not list ${METADATA} [dx-project] (test:container): ${listing.failure}${listing.output ? `\n${listing.output}` : ''}`
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(io.removeStaleContainer).not.toHaveBeenCalled();
    expect(io.boot).not.toHaveBeenCalled();
  });

  it('blocks specs and later transitions when verification fails after reseeding', async () => {
    io.restartAndVerify
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('installed bytes did not match'));

    await expect(execute({ only: [METADATA] })).rejects.toThrow('installed bytes did not match');

    expect(events).toEqual([
      'boot with org',
      `seed ${FIXTURE_MOUNT_PATH}`,
      'swap',
      `specs ${METADATA} [dx-project]`,
      `seed ${NOPROJECT_MOUNT}`,
      'teardown'
    ]);
  });

  it('reports the failed package and phase and continues running later suites', async () => {
    io.runSuite.mockImplementationOnce(({ pkg, phase }) => {
      events.push(`specs ${pkg} [${phase.name}]`);
      return false;
    });

    await expect(execute({ only: [METADATA, CORE] })).resolves.toBe(1);

    expect(events).toEqual([
      'boot with org',
      `seed ${FIXTURE_MOUNT_PATH}`,
      'swap',
      'restart and verify',
      `specs ${CORE} [dx-project]`,
      `specs ${METADATA} [dx-project]`,
      `seed ${NOPROJECT_MOUNT}`,
      'restart and verify',
      `specs ${METADATA} [no-project]`,
      'seed no-folder',
      'restart and verify',
      `specs ${METADATA} [no-folder]`,
      'teardown'
    ]);
    expect(io.seed).toHaveBeenLastCalledWith(handles[0], undefined);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(`failed in 1 suite(s): ${CORE} [dx-project]`));
    expect(console.log).toHaveBeenCalledWith(
      `    HTML report [dx-project]: packages/${CORE}/playwright-report/dx-project/index.html`
    );
  });

  it('reports an earlier suite failure when verification of the next phase fails', async () => {
    io.runSuite.mockReturnValueOnce(false);
    io.restartAndVerify
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('installed bytes did not match'));

    await expect(execute({ only: [METADATA] })).rejects.toThrow('installed bytes did not match');

    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(`failed in 1 suite(s): ${METADATA} [dx-project]`));
    expect(console.log).toHaveBeenCalledWith(
      `    HTML report [dx-project]: packages/${METADATA}/playwright-report/dx-project/index.html`
    );
  });

  it('reseeds multi-package in place and boots and verifies a fresh no-org container with no project default', async () => {
    const configs = ['.sf', '.sfdx'].map(dir => join(fixtureHostDir, dir, 'config.json'));
    const configAtBoot: boolean[][] = [];
    io.boot.mockImplementation(spec => {
      configAtBoot.push(configs.map(existsSync));
      return boot(spec);
    });
    io.listSuite.mockImplementation(({ phase }) => (phase.name === 'no-project' ? listNoMatch : listMatch));
    io.runSuite.mockImplementationOnce(suite => {
      for (const [index, dir] of ['.sf', '.sfdx'].entries()) {
        mkdirSync(join(fixtureHostDir, dir));
        writeFileSync(configs[index], JSON.stringify({ 'target-org': 'leftover@example.com' }));
      }
      return runSuite(suite);
    });
    // Leave the final workbench up, but even then the authenticated container must be replaced.
    await expect(execute({ only: [APEX_LOG], grep: 'selected tests', teardown: false })).resolves.toBe(0);

    expect(events).toEqual([
      'boot with org',
      `seed ${FIXTURE_MOUNT_PATH}`,
      'swap',
      'restart and verify',
      `specs ${APEX_LOG} [dx-project]`,
      `seed ${MULTIPACKAGE_MOUNT}`,
      'restart and verify',
      `specs ${APEX_LOG} [multi-package]`,
      'teardown',
      'boot without org',
      `seed ${FIXTURE_MOUNT_PATH}`,
      'swap',
      'restart and verify',
      `specs ${APEX_LOG} [no-org]`
    ]);
    const [orgBoot, noOrgBoot] = io.boot.mock.calls.map(([spec]) => spec);
    expect(orgBoot.bootEnv).toEqual(bootEnv);
    expect(noOrgBoot).not.toHaveProperty('bootEnv');
    expect(noOrgBoot.mounts).toContainEqual({ hostPath: fixtureHostDir, containerPath: FIXTURE_MOUNT_PATH });
    expect(configAtBoot[1]).toEqual([false, false]);
    const [orgHandle, noOrgHandle] = handles;
    expect(io.seed.mock.calls[1][0]).toBe(orgHandle);
    expect(io.seed.mock.calls[2][0]).toBe(noOrgHandle);
    expect(io.teardown).toHaveBeenCalledTimes(1);
    expect(io.teardown.mock.calls[0][0]).toBe(orgHandle);
    expect(io.swap.mock.calls[1][0]).toBe(noOrgHandle);
    expect(io.swap.mock.calls[1][1]).toEqual(vsixPaths);
    expect(io.restartAndVerify.mock.calls[2][0]).toBe(noOrgHandle);
    expect(io.restartAndVerify.mock.calls[2][1]).toBe(io.swap.mock.results[1].value);
    expect(authExtraOrgs).toHaveBeenCalledExactlyOnceWith(orgHandle.name);
  });

  it('runs a no-org-only selection without scratch-org setup and without reusing cached passes', async () => {
    io.listSuite.mockImplementation(({ phase }) => (phase.name === 'no-org' ? listMatch : listNoMatch));
    const selection = { only: [APEX_TESTING], grep: 'commands visibility when project is open but no org' };
    await expect(execute(selection)).resolves.toBe(0);
    await expect(execute(selection)).resolves.toBe(0);

    expect(prepareBootAuth).not.toHaveBeenCalled();
    expect(io.boot.mock.calls).toHaveLength(2);
    expect(io.boot.mock.calls[0][0]).not.toHaveProperty('bootEnv');
    expect(io.runSuite.mock.calls.map(([{ pkg, phase }]) => [pkg, phase.name])).toEqual([
      [APEX_TESTING, 'no-org'],
      [APEX_TESTING, 'no-org']
    ]);
    const envs = io.runSuite.mock.calls.map(([{ env }]) => env);
    expect(envs.map(env => env.WIREIT_CACHE)).toEqual(['none', 'none']);
    expect(new Set(envs.map(env => env.CB_UNDER_TEST)).size).toBe(2);
  });

  it('blocks the no-org suite when the artifact is missing Apex Testing', async () => {
    io.listSuite.mockImplementation(({ phase }) => (phase.name === 'no-org' ? listMatch : listNoMatch));
    io.swap.mockReturnValue(manifestFor([CORE]));

    await expect(execute({ only: [APEX_TESTING], grep: 'selected tests' })).rejects.toThrow(
      `VSIX swap manifest is missing extensions for no-org: ${APEX_TESTING}`
    );
    expect(io.runSuite).not.toHaveBeenCalled();
    expect(io.teardown).toHaveBeenCalledTimes(1);
  });
});
