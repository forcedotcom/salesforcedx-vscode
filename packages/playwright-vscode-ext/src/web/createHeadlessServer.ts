/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { open, type GalleryExtension } from '@vscode/test-web';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as path from 'node:path';
import { getEnvironmentVariable } from '../utils/environment';
import { resolveRepoRoot } from '../utils/repoRoot';

type HeadlessServerOptions = {
  /** Extension name for logging (e.g., "Org Browser", "Metadata") */
  extensionName: string;
  /** import.meta.dirname from the calling test/playwright/web/headlessServer.mts entry (not the process cwd) */
  callerDirname: string;
  /** Additional extension directory names to load (services is always included automatically) */
  additionalExtensionDirs?: string[];
  /**
   * Marketplace extensions (`publisher.name`) passed to `@vscode/test-web` `open()` as `extensionIds`.
   * Unversioned ids install the current gallery release.
   */
  extensionIds?: readonly GalleryExtension[];
  /**
   * Omit the caller's package as `extensionDevelopmentPath` so it does not activate.
   * Gallery language server under test belongs in {@link extensionIds}.
   */
  skipExtensionDevelopmentPath?: boolean;
  /**
   * Local folder to mount as the VS Code Web workspace (`vscode-test-web://mount`).
   * Use with {@link createTestWorkspace} so tests see `sfdx-project.json` and project files.
   *
   * Prefer {@link folderUri} when extensions must resolve the project with Node `fs`
   * (e.g. `@salesforce/core` `SfProject`): `folderPath` is always a virtual FS, so CLI-style
   * resolution does not see real disk files.
   */
  folderPath?: string;
  /**
   * Workspace folder URI (e.g. `file:///var/.../project`). Use for E2E that need a **file** workspace
   * so `SfProject` / `sf:project_opened` work; omit both this and `folderPath` for the default
   * `memfs:/dx-project` workspace, which activates Services through its filesystem provider.
   */
  folderUri?: string;
};

/** Creates and starts a headless VS Code web server for testing an extension with services */
export const createHeadlessServer = async (options: HeadlessServerOptions): Promise<void> => {
  try {
    // Resolve from the entry's location: '<pkg>/test/playwright/web' -> '<pkg>', independent of the process cwd.
    const packageRoot = path.resolve(options.callerDirname, '..', '..', '..');
    const extensionDevelopmentPath = options.skipExtensionDevelopmentPath ? undefined : packageRoot;

    // Collect all extension paths: services + any additional
    const extensionPaths = (options.additionalExtensionDirs ?? [])
      .concat(['salesforcedx-vscode-project-detection', 'salesforcedx-vscode-services'])
      .map(dir => path.resolve(packageRoot, '..', dir));
    Console.log(`🌐 Starting VS Code Web (headless) for ${options.extensionName} tests...`).pipe(Effect.runSync);
    if (extensionDevelopmentPath !== undefined) {
      Console.log(`📁 Extension path: ${extensionDevelopmentPath}`).pipe(Effect.runSync);
    }
    Console.log(`📦 Extension paths: ${extensionPaths.join(', ')}`).pipe(Effect.runSync);
    if (options.extensionIds !== undefined) {
      Console.log(`🏪 Marketplace extensions: ${options.extensionIds.map(extension => extension.id).join(', ')}`).pipe(
        Effect.runSync
      );
    }
    if (options.folderPath !== undefined) {
      Console.log(`📂 Workspace folderPath (virtual mount): ${options.folderPath}`).pipe(Effect.runSync);
    }
    if (options.folderUri !== undefined) {
      Console.log(`📂 Workspace folderUri: ${options.folderUri}`).pipe(Effect.runSync);
    }

    const repoRoot = resolveRepoRoot(options.callerDirname);
    const testRunnerDataDir = path.join(repoRoot, '.vscode-test-web');

    // Do not launch Chromium via @vscode/test-web — Playwright's test runner is the only browser client.
    // If browserType is chromium, test-web opens its own browser; when that browser's last page closes, it calls
    // server.close() (see @vscode/test-web open() → context.once('close', …)), killing port 3001 mid-run.
    await open({
      browserType: 'none',
      quality: 'stable',
      commit: getEnvironmentVariable('PLAYWRIGHT_WEB_VSCODE_COMMIT'),
      port: Number(getEnvironmentVariable('PORT')) || 3001,
      printServerLog: true,
      verbose: true,
      ...(extensionDevelopmentPath !== undefined ? { extensionDevelopmentPath } : {}),
      extensionPaths,
      ...(options.extensionIds !== undefined ? { extensionIds: [...options.extensionIds] } : {}),
      testRunnerDataDir,
      // Opening memfs activates Services through onFileSystem:memfs, matching the hosted Web Console.
      ...(options.folderUri !== undefined || options.folderPath === undefined
        ? { folderUri: options.folderUri ?? 'memfs:/dx-project' }
        : {}),
      ...(options.folderPath !== undefined ? { folderPath: options.folderPath } : {}),
      browserOptions: [
        '--disable-web-security',
        '--disable-features=VizDisplayCompositor',
        '--disable-features=IsolateOrigins,site-per-process',
        ...(getEnvironmentVariable('CI')
          ? [
              '--no-sandbox',
              '--disable-dev-shm-usage',
              '--disable-background-timer-throttling',
              '--disable-backgrounding-occluded-windows',
              '--disable-renderer-backgrounding'
            ]
          : [])
      ]
    });
  } catch (error) {
    Console.error('❌ Failed to start headless server:', error).pipe(Effect.runSync);
    process.exit(1);
  }
};

/** Sets up signal handlers for graceful shutdown */
export const setupSignalHandlers = (): void => {
  const shutdown = (): void => {
    Console.log('\n🛑 Shutting down headless server...').pipe(Effect.runSync);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};
