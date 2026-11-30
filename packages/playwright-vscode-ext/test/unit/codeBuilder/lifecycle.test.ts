/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { CONTAINER_PORT, pull, restart, run, teardown, type ReadinessProbe } from '../../../src/codeBuilder/lifecycle';
import type { CommandRunner } from '../../../src/codeBuilder/runner';
import type { BootEnv } from '../../../src/codeBuilder/auth';

const BOOT_ENV: BootEnv = { accessToken: 'TOK', instanceUrl: 'https://x.my.salesforce.com' };

const recorder = (): { runner: CommandRunner; calls: string[][] } => {
  const calls: string[][] = [];
  return { calls, runner: (file, args) => (calls.push([file, ...args]), '') };
};

const alwaysReady: ReadinessProbe = () => Promise.resolve(true);
const neverReady: ReadinessProbe = () => Promise.resolve(false);

describe('lifecycle', () => {
  it('pull issues docker pull', async () => {
    const { runner, calls } = recorder();
    await pull('img:latest', { runner });
    expect(calls[0]).toEqual(['docker', 'pull', 'img:latest']);
  });

  it('run builds the correct docker run argv (env, mount, port) and returns a healthy handle', async () => {
    const { runner, calls } = recorder();
    const handle = await run(
      {
        name: 'cb',
        imageRef: 'img:latest',
        publishedPort: 8123,
        bootEnv: BOOT_ENV,
        mounts: [{ hostPath: '/host/fixture', containerPath: '/home/codebuilder/fixture-project' }],
        readiness: { probe: alwaysReady, intervalMs: 1 }
      },
      { runner }
    );

    const runCall = calls.find(c => c[1] === 'run')!;
    expect(runCall).toContain('-d');
    expect(runCall).toEqual(expect.arrayContaining(['--name', 'cb']));
    expect(runCall).toEqual(expect.arrayContaining(['-e', 'SF_ACCESS_TOKEN=TOK']));
    expect(runCall).toEqual(expect.arrayContaining(['-e', 'INSTANCE_URL=https://x.my.salesforce.com']));
    expect(runCall).toEqual(expect.arrayContaining(['-v', '/host/fixture:/home/codebuilder/fixture-project']));
    expect(runCall).toEqual(expect.arrayContaining(['-p', `8123:${CONTAINER_PORT}`]));
    expect(runCall.at(-1)).toBe('img:latest');

    expect(handle).toEqual({
      name: 'cb',
      imageRef: 'img:latest',
      publishedUrl: 'http://localhost:8123',
      publishedPort: 8123,
      // run records the mounts it applied so downstream steps (seed) can validate against them.
      mounts: [{ hostPath: '/host/fixture', containerPath: '/home/codebuilder/fixture-project' }]
    });
    // The handle must NOT carry the access token (secret-leak guard).
    expect(handle).not.toHaveProperty('bootEnv');
  });

  it('run omits org env args for a no-org boot (bootEnv undefined)', async () => {
    const { runner, calls } = recorder();
    await run(
      {
        name: 'cb-noorg',
        imageRef: 'img:latest',
        publishedPort: 8123,
        // No bootEnv — a deliberate no-org boot (the image authenticates no org).
        mounts: [{ hostPath: '/host/fixture', containerPath: '/home/codebuilder/fixture-project' }],
        readiness: { probe: alwaysReady, intervalMs: 1 }
      },
      { runner }
    );

    const runCall = calls.find(c => c[1] === 'run')!;
    // No SF_ACCESS_TOKEN / INSTANCE_URL is injected, but the rest of the argv is unchanged.
    expect(runCall.join(' ')).not.toContain('SF_ACCESS_TOKEN');
    expect(runCall.join(' ')).not.toContain('INSTANCE_URL');
    expect(runCall).toEqual(expect.arrayContaining(['--name', 'cb-noorg']));
    expect(runCall).toEqual(expect.arrayContaining(['-v', '/host/fixture:/home/codebuilder/fixture-project']));
    expect(runCall).toEqual(expect.arrayContaining(['-p', `8123:${CONTAINER_PORT}`]));
  });

  it('run throws (with docker logs) AND tears down the container when readiness times out', async () => {
    const calls: string[][] = [];
    const runner: CommandRunner = (file, args) => {
      calls.push([file, ...args]);
      return args[0] === 'logs' ? 'boot failed line' : '';
    };
    await expect(
      run(
        {
          name: 'cb',
          imageRef: 'img',
          publishedPort: 8123,
          bootEnv: BOOT_ENV,
          readiness: { probe: neverReady, timeoutMs: 5, intervalMs: 1 }
        },
        { runner }
      )
    ).rejects.toThrow(/never became reachable[\s\S]*boot failed line/);
    // The just-started container is removed so a retry isn't blocked by a name conflict.
    expect(calls.find(c => c[0] === 'docker' && c[1] === 'rm' && c[2] === '-f' && c[3] === 'cb')).toBeDefined();
  });

  it('checks the deadline before sleeping: timeoutMs 0 fast-fails without probing (no trailing sleep)', async () => {
    const { runner } = recorder();
    let probes = 0;
    const countingProbe: ReadinessProbe = () => {
      probes += 1;
      return Promise.resolve(false);
    };
    await expect(
      run(
        {
          name: 'cb',
          imageRef: 'img',
          publishedPort: 8123,
          bootEnv: BOOT_ENV,
          readiness: { probe: countingProbe, timeoutMs: 0, intervalMs: 1000 }
        },
        { runner }
      )
    ).rejects.toThrow(/never became reachable/);
    // A spent budget must not burn a probe or a trailing interval sleep.
    expect(probes).toBe(0);
  });

  it('keeps probing until the workbench answers, then resolves without further probes', async () => {
    const { runner } = recorder();
    let probes = 0;
    const readyOnThird: ReadinessProbe = () => {
      probes += 1;
      return Promise.resolve(probes >= 3);
    };
    await run(
      {
        name: 'cb',
        imageRef: 'img',
        publishedPort: 8123,
        bootEnv: BOOT_ENV,
        readiness: { probe: readyOnThird, timeoutMs: 5000, intervalMs: 1 }
      },
      { runner }
    );
    expect(probes).toBe(3);
  });

  it('a hung probe is cut off by the overall budget (wait stays within timeoutMs)', async () => {
    const { runner } = recorder();
    const hung: ReadinessProbe = () => new Promise<boolean>(() => {});
    const started = Date.now();
    await expect(
      run(
        {
          name: 'cb',
          imageRef: 'img',
          publishedPort: 8123,
          bootEnv: BOOT_ENV,
          readiness: { probe: hung, timeoutMs: 50, intervalMs: 1000 }
        },
        { runner }
      )
    ).rejects.toThrow(/never became reachable/);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('restart issues docker restart then waits for readiness', async () => {
    const { runner, calls } = recorder();
    const handle = {
      name: 'cb',
      imageRef: 'img',
      publishedUrl: 'http://localhost:8123',
      publishedPort: 8123,
      mounts: []
    };
    const returned = await restart(handle, { probe: alwaysReady, intervalMs: 1 }, { runner });
    expect(calls.find(c => c[1] === 'restart')).toEqual(['docker', 'restart', 'cb']);
    expect(returned).toBe(handle);
  });

  it('teardown removes the container and swallows errors', async () => {
    const { runner, calls } = recorder();
    const handle = {
      name: 'cb',
      imageRef: 'img',
      publishedUrl: 'http://localhost:8123',
      publishedPort: 8123,
      mounts: []
    };
    await teardown(handle, { runner });
    expect(calls[0]).toEqual(['docker', 'rm', '-f', 'cb']);
    // A throwing runner must not propagate out of teardown (safe in finally/always cleanup).
    await expect(
      teardown(handle, {
        runner: () => {
          throw new Error('boom');
        }
      })
    ).resolves.toBeUndefined();
  });
});
