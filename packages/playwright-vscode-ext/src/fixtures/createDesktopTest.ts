/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// This is Node.js test infrastructure, not extension code
import type { WorkerFixtures, TestFixtures } from './desktopFixtureTypes';
import { test as base, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath } from '@vscode/test-electron';
import * as Console from 'effect/Console';
import * as Data from 'effect/Data';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { isNotNull, isNull } from 'effect/Predicate';
import { spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { getEnvironmentVariable } from '../utils/environment';
import { filterErrors, isWindowsDesktop } from '../utils/helpers';
import { resolveRepoRoot } from '../utils/repoRoot';
import { createEmptyTestWorkspace, createTestWorkspace } from './desktopWorkspace';
import { prepareVsixExtensions } from './vsixExtensions';

/** Close timeout before force-kill (outside macOS/Linux CI). */
const CLOSE_TIMEOUT_MS = 5000;

/** Per-fixture timeout (ms) for the `page` fixture setup — independent of the test-level timeout. */
const PAGE_FIXTURE_TIMEOUT_MS = isWindowsDesktop() ? 180_000 : 90_000;

/** Workbench-selector wait budget (ms) for a single `waitForWorkbenchWindow` attempt. */
const WORKBENCH_TIMEOUT_MS = 60_000;

/**
 * Thrown when the Electron window closes (or never becomes ready) during page setup.
 * On win32 this triggers a full app relaunch, then (if still failing) a Playwright
 * test-level retry — both yield a fresh window, avoiding the stale-page trap where
 * `firstWindow()` returns the same closed Page on a second call.
 */
class WindowsDesktopLaunchInstabilityError extends Data.TaggedError('WindowsDesktopLaunchInstabilityError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const isWindowClosedError = (error: unknown): boolean => {
  const message = getErrorMessage(error);
  return message.includes('has been closed') || message.includes('Target page');
};

/** Run `op`; if it fails with a window-closed error, rethrow as a named instability error (triggers win32 relaunch). */
const wrapWindowClose = async <T>(message: string, op: () => Promise<T>): Promise<T> => {
  try {
    return await op();
  } catch (error) {
    if (isWindowClosedError(error)) {
      throw new WindowsDesktopLaunchInstabilityError({ message, cause: error });
    }
    throw error;
  }
};

/**
 * Obtain a ready workbench Page from a freshly launched app. Builds readiness around
 * the first window of THIS app instance; never calls `firstWindow()` twice on the same
 * instance (a second call returns the same, possibly-closed Page — a stale-page trap).
 * Throws {@link WindowsDesktopLaunchInstabilityError} when the window closes before ready.
 */
const waitForWorkbenchWindow = async (
  electronApp: ElectronApplication,
  workbenchTimeout: number
): Promise<Page> => {
  const page = await wrapWindowClose('Electron window closed before first window was ready', async () => {
    const firstWindow = await electronApp.firstWindow();
    await firstWindow.waitForLoadState('domcontentloaded');
    return firstWindow;
  });

  // Electron ignores config's use.viewport — set explicitly for consistent sizing across CI runners
  await wrapWindowClose('Electron window closed before viewport could be set', () =>
    page.setViewportSize({ width: 1920, height: 1080 })
  );

  const { WORKBENCH } = await import('../utils/locators.js');
  await wrapWindowClose('Electron window closed before workbench was ready', () =>
    page.waitForSelector(WORKBENCH, { timeout: workbenchTimeout })
  );

  return page;
};

/**
 * Force-kill an Electron process tree on macOS/Linux. Playwright spawns Electron
 * with detached:true, giving it its own process group (PGID = PID). Sending
 * SIGKILL to -pid kills the entire group (main + GPU + crashpad + utility).
 * Then destroy stdio pipes so Node.js emits the ChildProcess 'exit' event —
 * without this, Playwright's worker teardown waits for pipe EOF and times out.
 */
const forceKillProcessGroup = (proc: ChildProcess): void => {
  const { pid } = proc;
  if (typeof pid !== 'number') return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {}
  proc.stdin?.destroy();
  proc.stdout?.destroy();
  proc.stderr?.destroy();
};

/** Resolve once `proc` exits (via the given event) or after `timeoutMs`, whichever comes first. */
const awaitProcExit = (proc: ChildProcess, { event, timeoutMs }: { event: 'close' | 'exit'; timeoutMs: number }): Promise<void> =>
  Effect.async<void>(resume => {
    if (isNotNull(proc.exitCode)) {
      resume(Effect.void);
      return;
    }
    const onExit = () => resume(Effect.void);
    proc.once(event, onExit);
    return Effect.sync(() => proc.off(event, onExit));
  }).pipe(Effect.timeoutOption(Duration.millis(timeoutMs)), Effect.asVoid, Effect.runPromise);

type CreateDesktopTestOptions = {
  /** __dirname from the calling extension's fixture file (e.g., '<pkg>/test/playwright/fixtures') */
  fixturesDir: string;
  /** Scratch alias for workspace `.sfdx/config.json` `target-org`. Omit or `undefined` → no `config.json` (no org). */
  orgAlias?: string;
  /** When true, use empty workspace (no sfdx-project.json). Default false. */
  emptyWorkspace?: boolean;
  /** Additional extension directory names to load (ex: ['salesforcedx-vscode-metadata'] for apex-testing "SFDX: Create Apex Class") */
  additionalExtensionDirs?: string[];
  /** Test-only extension paths, relative to the calling package, loaded as development extensions in all modes. */
  testExtensionPaths?: string[];
  /** Marketplace extension IDs (publisher.name) installed via `code --install-extension` once per worker. Use for hard `extensionDependencies` not built locally. */
  marketplaceExtensions?: string[];
  /** Minimum Marketplace extension versions required for a desktop test to run. Tests skip when an installed version is missing, malformed, or older. */
  minimumMarketplaceExtensionVersions?: Record<string, string>;
  /**
   * Omit the fixture package (`--extensionDevelopmentPath` and VSIX cache). Marketplace ids still install.
   * Set `disableOtherExtensions: false`; `--disable-extensions` blocks that install.
   */
  skipCurrentPackage?: boolean;
  /** When false, do not pass --disable-extensions (needed when loading multiple dev extensions). Default true. */
  disableOtherExtensions?: boolean;
  /** Optional user settings to write to User/settings.json (e.g. to reduce GitHub/Git prompts). */
  userSettings?: Record<string, unknown>;
  /** Optional setup that must complete before the configured workspace is created and VS Code launches. */
  beforeLaunch?: () => Promise<unknown>;
  /**
   * When true, install VSIXs and launch VS Code with --extensions-dir instead of --extensionDevelopmentPath.
   * Exercises the real shipping artifact (bundled dist/, packageUpdates, .vscodeignore).
   * Defaults to false; set E2E_FROM_VSIX=1 to enable without code changes.
   */
  useVsix?: boolean;
  /** Set false when the calling fixture starts recording after setup with page.screencast. Default true. */
  recordVideo?: boolean;
};

/**
 * Install marketplace extensions by ID into the given extensions dir using `code --install-extension <id>`.
 * Skips silently if `ids` is empty.
 */
const installMarketplaceExtensions = (
  extensionsDir: string,
  userDataDir: string,
  ids: string[],
  vscodeExecutable: string
): void => {
  if (ids.length === 0) return;
  const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutable);
  const failed = ids
    .map(id => ({
      id,
      status: spawnSync(
        cli,
        ['--extensions-dir', extensionsDir, '--user-data-dir', userDataDir, '--install-extension', id, '--force'],
        { stdio: 'inherit', shell: process.platform === 'win32' }
      ).status
    }))
    .filter(r => r.status !== 0);
  if (failed.length > 0) {
    throw new Error(`Marketplace extension install failed: ${failed.map(r => `${r.id} (exit ${r.status})`).join(', ')}`);
  }
};

const marketplaceExtensionVersions = (
  extensionsDir: string,
  userDataDir: string,
  vscodeExecutable: string
): Readonly<Record<string, string>> => {
  const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutable);
  const result = spawnSync(
    cli,
    ['--extensions-dir', extensionsDir, '--user-data-dir', userDataDir, '--list-extensions', '--show-versions'],
    { encoding: 'utf8', shell: process.platform === 'win32' }
  );
  if (result.status !== 0) return {};
  return Object.fromEntries(
    result.stdout
      .split('\n')
      .map(line => line.trim().match(/^(.+)@([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)$/u))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map(([, id, version]) => [id.toLowerCase(), version])
  );
};

export const meetsMinimumMarketplaceExtensionVersion = (version: string, minimum: string): boolean => {
  const parse = (value: string) => value.match(/^(\d+)\.(\d+)\.(\d+)/u)?.slice(1).map(Number);
  const current = parse(version);
  const required = parse(minimum);
  if (!current || !required) return false;
  for (const [index, part] of current.entries()) {
    if (part !== required[index]) return part > required[index];
  }
  return true;
};

/** Creates a Playwright test instance configured for desktop Electron testing with services extension */
export const createDesktopTest = (options: CreateDesktopTestOptions) => {
  const {
    fixturesDir,
    orgAlias,
    emptyWorkspace = false,
    additionalExtensionDirs = [],
    testExtensionPaths = [],
    marketplaceExtensions = [],
    minimumMarketplaceExtensionVersions = {},
    skipCurrentPackage = false,
    disableOtherExtensions = true,
    userSettings,
    beforeLaunch,
    recordVideo = true
  } = options;

  const useVsix = options.useVsix ?? getEnvironmentVariable('E2E_FROM_VSIX') === '1';

  // Current package name = the packages/<dir> that owns this fixture file.
  // fixturesDir is e.g. <repoRoot>/packages/salesforcedx-vscode-org-browser/test/playwright/fixtures
  const packageDir = path.basename(path.resolve(fixturesDir, '..', '..', '..'));

  const test = base.extend<TestFixtures, WorkerFixtures>({
    // Download VS Code once per worker (cached at repo root .vscode-test/)
    vscodeExecutable: [
      async ({}, use): Promise<void> => {
        const repoRoot = resolveRepoRoot(fixturesDir);
        const cachePath = path.join(repoRoot, '.vscode-test');
        const version = getEnvironmentVariable('PLAYWRIGHT_VSCODE_VERSION');
        const executablePath = await downloadAndUnzipVSCode({ version, cachePath });
        await use(executablePath);
      },
      { scope: 'worker' }
    ],

    // Install VSIXs once per worker into a hash-keyed cache dir (VSIX mode only)
    installedExtensionsDir: [
      async ({ vscodeExecutable }, use): Promise<void> => {
        if (!useVsix) {
          await use(undefined);
          return;
        }
        const repoRoot = resolveRepoRoot(fixturesDir);
        const { extensionsDir } = await prepareVsixExtensions({
          repoRoot,
          packageDirs: ['salesforcedx-vscode-services', packageDir, ...additionalExtensionDirs].filter(
            dir => !(skipCurrentPackage && dir === packageDir)
          ),
          vscodeExecutable,
          marketplaceExtensions
        });
        await use(extensionsDir);
      },
      { scope: 'worker' }
    ],

    // Create workspace directory (shared with electronApp so tests can access path)
    workspaceDir: async ({}, use): Promise<void> => {
      await beforeLaunch?.();
      const dir = emptyWorkspace ? await createEmptyTestWorkspace() : await createTestWorkspace(orgAlias);
      await use(dir);
    },

    // Launch fresh Electron instance per test
      electronApp: async ({ vscodeExecutable, workspaceDir, installedExtensionsDir }, use): Promise<void> => {
      // User data dir must live OUTSIDE the opened workspace folder. On VS Code 1.124 (Chromium 148)
      // placing it inside the workspace makes the Electron main process exit before the first window
      // opens ("Waiting for the debugger to disconnect"), so electronApp.firstWindow() throws
      // "Target page, context or browser has been closed".
      // Cleaned up in the finally block below (it lives in os.tmpdir(), outside the workspace,
      // so it is no longer removed implicitly with the workspace dir).
      const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-e2e-user-data-'));
      const effectiveUserSettings = {
        'files.simpleDialog.enable': true, // Use VS Code's simple dialog instead of native OS dialog (visible in Electron)
        'window.menuStyle': 'custom', // Keep context menus in the DOM so Playwright can interact with them on macOS.
        'settingsSync.enabled': false, // Prevent Settings Sync from overwriting test settings
        'salesforcedx-vscode-salesforcedx.enableFileTraces': true,
        // Avoid GitHub/Git prompts opening the system browser during local E2E (oauth, autofetch, etc.)
        'github.gitAuthentication': false,
        'git.terminalAuthentication': false,
        'git.autofetch': false,
        'git.openRepositoryInParentFolders': 'never',
        // Suppress Copilot/Chat setup dialogs that trigger GitHub OAuth on startup
        'chat.commandCenter.enabled': false,
        'chat.setupFromDialog': false,
        'workbench.startupEditor': 'none',
        'workbench.enableExperiments': false,
        'extensions.autoCheckUpdates': false,
        'extensions.autoUpdate': false,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        // Tag e2e telemetry/spans so they can be filtered out from real-user analytics
        'salesforcedx-vscode-core.telemetry-tag': 'e2e-test',
        ...userSettings
      };
      if (Object.keys(effectiveUserSettings).length > 0) {
        const userSettingsDir = path.join(userDataDir, 'User');
        await fs.mkdir(userSettingsDir, { recursive: true });
        await fs.writeFile(path.join(userSettingsDir, 'settings.json'), JSON.stringify(effectiveUserSettings, null, 2));
      }

      const packageRoot = path.resolve(fixturesDir, '..', '..', '..');
      const testExtensionArgs = testExtensionPaths.map(
        extensionPath => `--extensionDevelopmentPath=${path.resolve(packageRoot, extensionPath)}`
      );
      const videosDir = path.join(packageRoot, 'test-results', 'videos');
      if (recordVideo) {
        await fs.mkdir(videosDir, { recursive: true });
      }

      // Explicitly disable built-in GitHub/Microsoft/Copilot/Chat extensions that can trigger
      // sign-in modals or the GitHub OAuth browser tab on startup. `--disable-extensions` only
      // disables user-installed extensions; built-ins must be disabled individually.
      const disabledBuiltins = [
        'vscode.github',
        'vscode.github-authentication',
        'vscode.microsoft-authentication',
        'GitHub.vscode-pull-request-github',
        'GitHub.copilot',
        'GitHub.copilot-chat',
        // Azure MS sign-in prompts during local desktop E2E (not needed for Salesforce extension tests).
        'ms-vscode.azure-account'
      ].map(id => `--disable-extension=${id}`);

      const startupArgs = [
        // Align with `vscode-test`/runTest.ts: suppress welcome/release-notes churn and updates.
        // `--skip-welcome` is critical to avoid first-run sign-in modals blocking desktop Playwright runs.
        '--disable-updates',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-gpu-sandbox',
        '--disable-workspace-trust',
        '--no-sandbox',
        workspaceDir
      ];

      const launchArgs = useVsix
        ? [
          // VSIX mode: extensions installed into hash-keyed cache dir; no dev path needed
          `--user-data-dir=${userDataDir}`,
          `--extensions-dir=${installedExtensionsDir}`,
          ...testExtensionArgs,
          ...disabledBuiltins,
          ...startupArgs
        ]
        : await (async (): Promise<string[]> => {
          // Keep the extensions dir outside the opened workspace folder for the same reason as userDataDir.
          // Nested under userDataDir so it shares its lifetime and is removed by the same teardown cleanup.
          const temporaryExtensionsDir = path.join(userDataDir, 'extensions');
          await fs.mkdir(temporaryExtensionsDir, { recursive: true });
          // Install marketplace deps (e.g. extensionDependencies not built locally) into the per-test extensions dir
          installMarketplaceExtensions(temporaryExtensionsDir, userDataDir, marketplaceExtensions, vscodeExecutable);
          const extensionArgs = [
            // Extension path is the package root (contains package.json and bundled dist/index.js)
            ...(skipCurrentPackage ? [] : [packageRoot]),
            ...additionalExtensionDirs
              .concat(['salesforcedx-vscode-services'])
              .map(dir => path.resolve(packageRoot, '..', dir))
          ].map(p => `--extensionDevelopmentPath=${p}`);
          return [
            `--user-data-dir=${userDataDir}`,
            `--extensions-dir=${temporaryExtensionsDir}`,
            ...extensionArgs,
            ...testExtensionArgs,
            ...(disableOtherExtensions ? ['--disable-extensions'] : []),
            ...disabledBuiltins,
            ...startupArgs
          ];
        })();
      const extensionsDir = launchArgs.find(arg => arg.startsWith('--extensions-dir='))?.slice('--extensions-dir='.length);
      const installedMarketplaceExtensionVersions = extensionsDir
        ? marketplaceExtensionVersions(extensionsDir, userDataDir, vscodeExecutable)
        : {};

      const launchElectron = (): Promise<ElectronApplication> =>
        electron.launch({
          executablePath: vscodeExecutable,
          args: launchArgs,
          // Codex and some editor-integrated terminals set ELECTRON_RUN_AS_NODE=1
          // for their own Electron process. Passing it through makes VS Code run
          // as Node and reject Electron launch flags instead of opening the app.
          env: {
            ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE')),
            VSCODE_DESKTOP: '1'
          } as Record<string, string>,
          timeout: 60_000,
          recordVideo: recordVideo
            ? { dir: videosDir, size: { width: 1920, height: 1080 } }
            : undefined
        });

      // Best-effort kill of one app instance so a relaunch (or teardown) does not leak processes.
      const killApp = async (app: ElectronApplication): Promise<void> => {
        const proc = app.process?.();
        Console.log(`[teardown] pid=${proc?.pid} platform=${process.platform} CI=${getEnvironmentVariable('CI')}`).pipe(
          Effect.runSync
        );

        if (process.platform !== 'win32' && getEnvironmentVariable('CI')) {
          // macOS/Linux CI: electronApp.close() hangs via CDP, leaving a dangling Promise
          // that Playwright's worker teardown waits on (60s timeout). Kill the entire
          // process group and destroy stdio pipes so the ChildProcess 'exit' event fires.
          if (proc) {
            forceKillProcessGroup(proc);
            // Wait for Node.js to register the exit (pipes closed → 'close' event → 'exit' event)
            await awaitProcExit(proc, { event: 'close', timeoutMs: 10_000 });
          }
          Console.log(`[teardown] exitCode=${proc?.exitCode} killed=${proc?.killed}`).pipe(Effect.runSync);
        } else {
          try {
            await Effect.promise(() => app.close()).pipe(
              Effect.timeoutOption(Duration.millis(CLOSE_TIMEOUT_MS)),
              Effect.runPromise
            );
          } catch {}
          // Force-kill only this launched app if graceful close failed or timed out.
          if (isNull(proc?.exitCode)) {
            if (process.platform === 'win32') {
              try {
                process.kill(proc.pid!, 'SIGKILL');
              } catch {}
              // Wait for the process to actually exit before callers run fs.rm — a still-running
              // VS Code holds file handles (e.g. @unrs/resolver-binding-wasm32-wasi) under userDataDir,
              // causing EPERM on cleanup. Race a short timeout so teardown never hangs.
              await awaitProcExit(proc, { event: 'exit', timeoutMs: 5000 });
            } else {
              forceKillProcessGroup(proc);
              await awaitProcExit(proc, { event: 'close', timeoutMs: 10_000 });
            }
          }
        }
      };

      const firstApp = await launchElectron();
      // Mutable holder so teardown always kills the latest-launched app (after any relaunch).
      const current: { app: ElectronApplication } = { app: firstApp };

      const relaunch = async (): Promise<ElectronApplication> => {
        await killApp(current.app);
        current.app = await launchElectron();
        return current.app;
      };

      try {
        await use({ app: firstApp, relaunch, marketplaceExtensionVersions: installedMarketplaceExtensionVersions });
      } finally {
        await killApp(current.app);
        // Remove the temp user-data dir (and its nested extensions dir) now that the process is gone.
        // On Windows the just-killed VS Code may still hold file handles briefly, so fs.rm hits EBUSY/EPERM
        // (force only suppresses ENOENT). maxRetries retries those with backoff; best-effort so a leftover
        // temp dir never fails the test. win32 gets more retries/longer delay — file-handle release lags there.
        try {
          await fs.rm(userDataDir, {
            recursive: true,
            force: true,
            maxRetries: process.platform === 'win32' ? 20 : 10,
            retryDelay: process.platform === 'win32' ? 300 : 200
          });
        } catch {}
        Console.log('[teardown] done').pipe(Effect.runSync);
      }
    },

    // Build a ready workbench Page. firstWindow() is never retried on the same app instance
    // (a second call returns the same, possibly-closed Page). On win32 launch instability the
    // whole app is relaunched once for a fresh window; if that still fails, a named error
    // triggers Playwright's test-level retries (fresh worker + fresh app).
    page: [
      async ({ electronApp }, use, testInfo) => {
        const incompatibleExtension = Object.entries(minimumMarketplaceExtensionVersions).find(([id, minimum]) => {
          const version = electronApp.marketplaceExtensionVersions[id.toLowerCase()];
          return !version || !meetsMinimumMarketplaceExtensionVersion(version, minimum);
        });
        if (incompatibleExtension) {
          const [id, minimum] = incompatibleExtension;
          const version = electronApp.marketplaceExtensionVersions[id.toLowerCase()];
          testInfo.skip(true, `${id} ${minimum} or newer is required; found ${version ?? 'no installed version'}.`);
        }
        const setupPage = async (app: ElectronApplication): Promise<Page> => {
          const page = await waitForWorkbenchWindow(app, WORKBENCH_TIMEOUT_MS);

          // Capture console logs (especially errors) for debugging
          page.on('console', msg => {
            if (
              msg.type() !== 'error' ||
              filterErrors([{ text: msg.text(), url: msg.location()?.url || '' }]).length === 0
            ) {
              return;
            }
            Console.log(`[Electron Console Error] ${msg.text()}`).pipe(Effect.runSync);
            // Also log the location if available
            const { url, lineNumber } = msg.location() ?? {};
            if (url) {
              Console.log(`  at ${url}:${lineNumber}`).pipe(Effect.runSync);
            }
          });

          return page;
        };

        const readyPage = await (async (): Promise<Page> => {
          try {
            return await setupPage(electronApp.app);
          } catch (error) {
            if (!(isWindowsDesktop() && error instanceof WindowsDesktopLaunchInstabilityError)) {
              throw error;
            }
            Console.log(`[page] win32 launch instability — relaunching electron app: ${error.message}`).pipe(
              Effect.runSync
            );
            const relaunched = await electronApp.relaunch();
            return await setupPage(relaunched);
          }
        })();

        await use(readyPage);
      },
      { scope: 'test', timeout: PAGE_FIXTURE_TIMEOUT_MS }
    ]
  });
  test.afterEach(async ({ page }, testInfo) => {
    // When hooks time out or the page fixture tears down early, `page` can be null — guard all access
    if (!page) {
      return;
    }

    if (getEnvironmentVariable('DEBUG_MODE') && testInfo.status !== 'passed') {
      Console.log('\n🔍 DEBUG_MODE: Test failed - pausing to keep VS Code window open.').pipe(Effect.runSync);
      Console.log('Press Resume in Playwright Inspector or close VS Code window to continue.').pipe(Effect.runSync);
      await page.pause();
    }

    // Do not rename page.video().path() here: Playwright still owns the temporary file until
    // the browser context closes, and renaming it in afterEach prevents Playwright from saving
    // the video artifact. The native video.webm attachment is finalized during fixture teardown.
  });
  return test;
};
