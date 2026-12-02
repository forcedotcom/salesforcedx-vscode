/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type ElectronApplication } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createDesktopTest } from '../../../src/fixtures/createDesktopTest';
import { getEnvironmentVariable } from '../../../src/utils/environment';
import { waitForVSCodeWorkbench } from '../../../src/utils/helpers';

const processGroupPids = (pid: number): number[] =>
  execFileSync('ps', ['-axo', 'pid=,pgid='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map(line => line.trim().split(/\s+/u).map(Number))
    .filter(([, pgid]) => pgid === pid)
    .map(([processPid]) => processPid);

const normalVsCodePids = (): number[] =>
  execFileSync('ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })
    .split('\n')
    .filter(line =>
      /\/Applications\/Visual Studio Code(?: - Insiders)?\.app\/Contents\/MacOS\/(?:Code|Electron)$/u.test(line)
    )
    .map(line => Number(line.trim().split(/\s+/u)[0]));

const test = createDesktopTest({
  fixturesDir: `${__dirname}/../fixtures`,
  emptyWorkspace: true,
  skipCurrentPackage: true,
  recordVideo: false
}).extend<{ appProcesses: ChildProcess[] }>({
  appProcesses: async ({}, use) => {
    await use([]);
  },
  // Electron depends on workspaceDir, so these checks run AFTER the real fixture's final teardown.
  workspaceDir: async ({ workspaceDir, appProcesses }, use, testInfo) => {
    const normalPids = normalVsCodePids();
    const unrelated = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { detached: true });
    await once(unrelated, 'spawn');
    try {
      await use(workspaceDir);
      for (const proc of appProcesses) {
        await expect
          .poll(() => processGroupPids(proc.pid!), {
            message: `Launched VS Code process group ${proc.pid} must exit, including final fixture teardown`,
            timeout: 5000
          })
          .toEqual([]);
      }
      expect(unrelated.exitCode, 'Unrelated process must remain running').toBeNull();
      expect(unrelated.signalCode, 'Unrelated process must not receive a termination signal').toBeNull();
      expect(() => process.kill(unrelated.pid!, 0), 'Unrelated process must still exist').not.toThrow();
      for (const pid of normalPids) {
        expect(() => process.kill(pid, 0), `Normal VS Code ${pid} must remain running`).not.toThrow();
      }
      await testInfo.attach('final-process-exit', {
        body: JSON.stringify({
          launchedPids: appProcesses.map(proc => proc.pid),
          remainingGroupPids: appProcesses.flatMap(proc => processGroupPids(proc.pid!)),
          unrelatedPid: unrelated.pid,
          normalVsCodePidsStillRunning: normalPids
        }),
        contentType: 'application/json'
      });
    } finally {
      const exited = once(unrelated, 'close', { signal: AbortSignal.timeout(5000) });
      unrelated.kill('SIGKILL');
      await exited;
    }
  }
});

test.skip(
  getEnvironmentVariable('VSCODE_DESKTOP') !== '1' || process.platform === 'win32' || !!getEnvironmentVariable('CI'),
  'Exercises local macOS/Linux graceful-close fallback'
);

test('bounds rejected and timed-out desktop close without killing unrelated processes', async ({
  electronApp,
  appProcesses,
  page
}, testInfo) => {
  test.setTimeout(180_000);
  await waitForVSCodeWorkbench(page);
  appProcesses.push(electronApp.app.process());

  const verifyClose = (outcome: 'rejection' | 'timeout') => async (app: ElectronApplication) =>
    test.step(`${outcome}: close only the launched process group within its teardown budget`, async () => {
      const proc = app.process();
      const groupPids = processGroupPids(proc.pid!);
      expect(groupPids.length, 'Must exercise VS Code main and child processes').toBeGreaterThan(1);

      // Only replace the close request; launch, process-group termination, waits and cleanup are real.
      if (outcome === 'rejection') app.close = () => Promise.reject(new Error('Injected close rejection'));
      if (outcome === 'timeout') app.close = () => Promise.withResolvers<void>().promise;

      const budgetMs = { rejection: 10_000, timeout: 15_000 }[outcome];
      const started = performance.now();
      const closed = once(proc, 'close', { signal: AbortSignal.timeout(budgetMs + 1000) }).then(async () => {
        await expect
          .poll(() => processGroupPids(proc.pid!), {
            message: 'No child processes may remain in the launched group',
            timeout: budgetMs + 1000
          })
          .toEqual([]);
        return performance.now() - started;
      });
      const [elapsedMs, nextApp] = await Promise.all([closed, electronApp.relaunch()]);
      appProcesses.push(nextApp.process());

      expect(
        elapsedMs,
        'Close plus process-exit wait must stay within its budget (plus 1s scheduling margin)'
      ).toBeLessThan(budgetMs + 1000);
      expect(
        elapsedMs,
        'Pending close must receive its 5s grace period (minus 100ms timer margin)'
      ).toBeGreaterThanOrEqual(outcome === 'timeout' ? 4900 : 0);
      expect(proc.signalCode, `${outcome} must force-terminate the launched application`).toBe('SIGKILL');
      await testInfo.attach(`close-${outcome}`, {
        body: JSON.stringify({
          pid: proc.pid,
          groupPids,
          elapsedMs,
          exitCode: proc.exitCode,
          signalCode: proc.signalCode
        }),
        contentType: 'application/json'
      });
      await waitForVSCodeWorkbench(await nextApp.firstWindow());
      return nextApp;
    });

  const afterRejection = await verifyClose('rejection')(electronApp.app);
  await verifyClose('timeout')(afterRejection);
});
