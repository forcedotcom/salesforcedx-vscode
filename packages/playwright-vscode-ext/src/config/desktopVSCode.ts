/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { downloadAndUnzipVSCode, type DownloadOptions } from '@vscode/test-electron';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lock } from 'proper-lockfile';
import { getEnvironmentVariable } from '../utils/environment';

export const downloadDesktopVSCode = async (reporter?: DownloadOptions['reporter']): Promise<string> => {
  const cachePath =
    getEnvironmentVariable('PLAYWRIGHT_VSCODE_CACHE_PATH') ?? join(homedir(), '.cache', 'salesforce-vscode-test');
  await mkdir(cachePath, { recursive: true });
  // test-electron extracts in place. Serialize downloads across workers and worktrees.
  const release = await lock(cachePath, {
    lockfilePath: join(cachePath, 'download.lock'),
    stale: 60_000,
    retries: { retries: 300, factor: 1, minTimeout: 1000 }
  });
  try {
    return await downloadAndUnzipVSCode({
      version: getEnvironmentVariable('PLAYWRIGHT_VSCODE_VERSION'),
      cachePath,
      reporter
    });
  } finally {
    await release();
  }
};
