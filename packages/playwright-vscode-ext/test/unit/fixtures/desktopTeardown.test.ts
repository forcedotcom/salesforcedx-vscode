/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ElectronApplication, test as base } from '@playwright/test';
import { ChildProcess } from 'node:child_process';
import { vi } from 'vitest';
import { createDesktopTest } from '../../../src/fixtures/createDesktopTest';
import type { TestFixtures, WorkerFixtures } from '../../../src/fixtures/desktopFixtureTypes';

type DesktopFixtures = Parameters<typeof base.extend<TestFixtures, WorkerFixtures>>[0];
type ElectronAppFixture = Extract<DesktopFixtures['electronApp'], (...args: never[]) => unknown>;

const { extend, launch } = vi.hoisted(() => ({
  extend: vi.fn<(fixtures: DesktopFixtures) => { afterEach: () => void }>(() => ({ afterEach: () => undefined })),
  launch: vi.fn<() => Promise<Pick<ElectronApplication, 'close' | 'process'>>>()
}));

vi.mock('@playwright/test', () => ({ test: { extend }, _electron: { launch } }));

const runTeardown = async () => {
  const fixturesDir = `${__dirname}/../../playwright/fixtures`;
  createDesktopTest({ fixturesDir, useVsix: false, recordVideo: false, skipCurrentPackage: true });
  const fixture = extend.mock.lastCall![0].electronApp as ElectronAppFixture;
  // Playwright normally supplies every fixture and TestInfo; this fixture only consumes these three inputs.
  await Reflect.apply(fixture, undefined, [
    { vscodeExecutable: process.execPath, workspaceDir: fixturesDir, installedExtensionsDir: undefined },
    () => Promise.resolve()
  ]);
};

describe.skipIf(process.platform === 'win32')('local desktop teardown', () => {
  beforeEach(() => {
    vi.stubEnv('CI', undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const setup = (close: ElectronApplication['close']) => {
    const proc = new ChildProcess();
    Object.defineProperty(proc, 'pid', { value: 2_000_000_000 });
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      setImmediate(() => {
        Object.defineProperty(proc, 'signalCode', { value: 'SIGKILL' });
        proc.emit('close', undefined, 'SIGKILL');
      });
      return true;
    });
    launch.mockResolvedValue({ process: () => proc, close });
    return { proc, kill };
  };

  it('does not force-kill after successful close', async () => {
    const close = vi.fn(() => {
      Object.defineProperty(proc, 'exitCode', { value: 0 });
      return Promise.resolve();
    });
    const { proc, kill } = setup(close);

    await runTeardown();

    expect(close).toHaveBeenCalledOnce();
    expect(kill).not.toHaveBeenCalled();
  });

  it('kills only the launched process group when close rejects', async () => {
    const close = vi.fn(() => Promise.reject(new Error('Close rejected')));
    const { proc, kill } = setup(close);

    await runTeardown();

    expect(close).toHaveBeenCalledOnce();
    expect(kill.mock.calls).toEqual([[-proc.pid!, 'SIGKILL']]);
    expect(proc.listenerCount('close')).toBe(0);
  });

  it('waits 5 seconds for pending close, then kills only the launched process group', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    const closeStarted = Promise.withResolvers<void>();
    const close = vi.fn(() => {
      closeStarted.resolve();
      return Promise.withResolvers<void>().promise;
    });
    const { proc, kill } = setup(close);
    const teardown = runTeardown();
    await closeStarted.promise;

    await vi.advanceTimersByTimeAsync(4999);
    expect(kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await teardown;

    expect(close).toHaveBeenCalledOnce();
    expect(kill.mock.calls).toEqual([[-proc.pid!, 'SIGKILL']]);
    expect(proc.listenerCount('close')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
