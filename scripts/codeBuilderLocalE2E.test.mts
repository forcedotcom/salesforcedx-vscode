/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FIXTURE_MOUNT_PATH, makeManifest, type ContainerHandle } from '@salesforce/playwright-vscode-ext';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCodeBuilderPhases } from './codeBuilderLocalE2E.mts';

vi.mock('node:child_process', { spy: true });
vi.mock('node:fs', { spy: true });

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

type PhaseIo = Required<NonNullable<Parameters<typeof runCodeBuilderPhases>[1]['io']>>;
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
    resetDxFixture: vi.fn(),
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
    clearDxOrgState: vi.fn<PhaseIo['clearDxOrgState']>(() => {
      events.push('clear DX org state');
      for (const dir of ['.sf', '.sfdx']) {
        rmSync(join(fixtureHostDir, dir), { recursive: true, force: true });
      }
    }),
    teardown: vi.fn<PhaseIo['teardown']>(() => {
      events.push('teardown');
    }),
    recentLogs: vi.fn()
  } satisfies PhaseIo;

  const execute = (
    opts: Pick<Parameters<typeof runCodeBuilderPhases>[0], 'only' | 'grep'> & { teardown?: boolean },
    phaseIo: Partial<PhaseIo> = io
  ) =>
    runCodeBuilderPhases(
      { teardown: true, debug: false, ...opts },
      { image: 'codebuilder:test', prepare, prepareBootAuth, fixtureHostDir, io: phaseIo }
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
      'clear DX org state',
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
      'clear DX org state',
      'teardown'
    ]);
    expect(io.seed).toHaveBeenLastCalledWith(handles[0], undefined);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(`failed in 1 suite(s): ${CORE} [dx-project]`));
    expect(console.log).toHaveBeenCalledWith(
      `    HTML report [dx-project]: packages/${CORE}/playwright-report/dx-project/index.html`
    );
  });

  it('preserves the verification failure and reports the earlier suite failure when cleanup also fails', async () => {
    const verificationError = new Error('installed bytes did not match');
    const cleanupError = new Error('rm: Directory not empty');
    io.runSuite.mockReturnValueOnce(false);
    io.restartAndVerify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(verificationError);
    io.clearDxOrgState.mockImplementationOnce(() => {
      throw cleanupError;
    });

    await expect(execute({ only: [METADATA] })).rejects.toBe(verificationError);

    expect(console.error).toHaveBeenCalledWith(`Could not clean up ${handles[0].name}:`, cleanupError);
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
      'clear DX org state',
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
    expect(io.clearDxOrgState).toHaveBeenCalledExactlyOnceWith(orgHandle, fixtureHostDir);
    expect(io.teardown).toHaveBeenCalledTimes(1);
    expect(io.teardown.mock.calls[0][0]).toBe(orgHandle);
    expect(io.swap.mock.calls[1][0]).toBe(noOrgHandle);
    expect(io.swap.mock.calls[1][1]).toEqual(vsixPaths);
    expect(io.restartAndVerify.mock.calls[2][0]).toBe(noOrgHandle);
    expect(io.restartAndVerify.mock.calls[2][1]).toBe(io.swap.mock.results[1].value);
    expect(authExtraOrgs).toHaveBeenCalledExactlyOnceWith(orgHandle.name);
  });

  it('attempts deletion once in the workbench before teardown and blocks the no-org group if deletion fails', async () => {
    const error = Object.assign(new Error('rm failed'), { stderr: 'rm: Directory not empty\n' });
    vi.mocked(execFileSync)
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockReturnValueOnce('');
    const { clearDxOrgState: _clearDxOrgState, teardown: _teardown, ...phaseIo } = io;

    await expect(execute({ only: [APEX_TESTING] }, phaseIo)).rejects.toBe(error);

    expect(execFileSync).toHaveBeenCalledTimes(2);
    expect(execFileSync).toHaveBeenNthCalledWith(
      1,
      'docker',
      [
        'exec',
        '-u',
        'root',
        handles[0].name,
        'bash',
        '-c',
        expect.any(String),
        'rm',
        '-rf',
        '--',
        `${FIXTURE_MOUNT_PATH}/.sf`,
        `${FIXTURE_MOUNT_PATH}/.sfdx`
      ],
      expect.anything()
    );
    expect(execFileSync).toHaveBeenNthCalledWith(2, 'docker', ['rm', '-f', handles[0].name], expect.anything());
    expect(io.boot).toHaveBeenCalledTimes(1);
  });

  it.each(['No such container: workbench', 'container abcd0123 is not running'])(
    'clears host-accessible bind-mounted state before teardown when Docker reports %s',
    async daemonError => {
      const teardownError = new Error('Docker could not remove the workbench');
      const orgStatePaths = ['.sf', '.sfdx'].map(dir => join(fixtureHostDir, dir));
      for (const path of orgStatePaths) {
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, 'config.json'), 'stale');
      }
      vi.mocked(execFileSync)
        .mockImplementationOnce(() => {
          throw Object.assign(new Error('docker exec failed'), {
            stderr: `Error response from daemon: ${daemonError}\n`
          });
        })
        .mockImplementationOnce(() => {
          expect(orgStatePaths.map(existsSync)).toEqual([false, false]);
          throw teardownError;
        });
      const { clearDxOrgState: _clearDxOrgState, teardown: _teardown, ...phaseIo } = io;

      await expect(execute({ only: [APEX_TESTING] }, phaseIo)).rejects.toBe(teardownError);

      expect(execFileSync).toHaveBeenCalledTimes(2);
      expect(execFileSync).toHaveBeenNthCalledWith(2, 'docker', ['rm', '-f', handles[0].name], expect.anything());
      expect(io.boot).toHaveBeenCalledTimes(1);
    }
  );

  it('does not reset the fixture or boot if Docker cannot remove the stale container', async () => {
    const error = new Error('Error response from daemon: removal of container is already in progress');
    vi.mocked(spawnSync).mockReturnValueOnce({ pid: 0, output: [], stdout: '', stderr: '', status: 1, signal: null });
    vi.mocked(execFileSync).mockImplementationOnce(() => {
      throw error;
    });
    const { removeStaleContainer: _removeStaleContainer, ...phaseIo } = io;

    await expect(execute({ only: [CORE] }, phaseIo)).rejects.toBe(error);

    expect(io.resetDxFixture).not.toHaveBeenCalled();
    expect(io.boot).not.toHaveBeenCalled();
  });

  it('uses a root container when pre-boot host permission repair is denied', async () => {
    for (const dir of ['.sf', '.sfdx']) {
      mkdirSync(join(fixtureHostDir, dir), { recursive: true });
      writeFileSync(join(fixtureHostDir, dir, 'config.json'), 'stale');
    }
    vi.mocked(rmSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });
    vi.mocked(chmodSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    });
    vi.mocked(execFileSync).mockReturnValue('');
    const { resetDxFixture: _resetDxFixture, ...phaseIo } = io;

    await expect(execute({ only: [CORE] }, phaseIo)).resolves.toBe(0);

    expect(io.removeStaleContainer).toHaveBeenCalledBefore(vi.mocked(execFileSync));
    expect(execFileSync).toHaveBeenNthCalledWith(
      1,
      'docker',
      expect.arrayContaining([
        'run',
        '--rm',
        'root',
        `type=bind,source=${fixtureHostDir},target=${FIXTURE_MOUNT_PATH}`,
        'rm',
        'codebuilder:test',
        `${FIXTURE_MOUNT_PATH}/.sf`,
        `${FIXTURE_MOUNT_PATH}/.sfdx`
      ]),
      expect.anything()
    );
    expect(execFileSync).toHaveBeenCalledBefore(io.boot);
  });

  it('propagates unrelated pre-boot deletion failures without starting Docker cleanup', async () => {
    const error = Object.assign(new Error('input/output error'), { code: 'EIO' });
    vi.mocked(execFileSync).mockReturnValue('');
    vi.mocked(rmSync).mockImplementationOnce(() => {
      throw error;
    });
    const { resetDxFixture: _resetDxFixture, ...phaseIo } = io;

    await expect(execute({ only: [CORE] }, phaseIo)).rejects.toBe(error);

    expect(execFileSync).not.toHaveBeenCalled();
    expect(io.boot).not.toHaveBeenCalled();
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
