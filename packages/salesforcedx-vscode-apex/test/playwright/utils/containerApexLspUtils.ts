/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import { openFileFromExplorerTree } from '@salesforce/playwright-vscode-ext';

/**
 * UI-only Apex LSP readiness: wait for the "Indexing complete" language-status button — enough for
 * specs that don't restart the LSP. apexLspRestart, which does, uses apexLspUtils' disk-checking
 * variant on both targets instead (via sharedWorkspaceDirTest's `workspaceDir`). `toBeVisible`
 * auto-retries until the button's accessible name settles to "Indexing complete", so a late/flickering
 * status flip is tolerated within the generous bound.
 */
export const waitForApexLspReady = async (page: Page): Promise<void> => {
  await expect(page.getByRole('button', { name: /Indexing complete/ })).toBeVisible({ timeout: 120_000 });
};

/** Open an Apex file from the Explorer with a longer retry budget for container LSP tests. */
export const openApexFileFromExplorerTree = async (
  page: Page,
  fileName: string,
  parentFolders: readonly string[]
): Promise<void> => {
  await expect(async () => {
    await openFileFromExplorerTree(page, fileName, parentFolders);
  }).toPass({ timeout: 120_000, intervals: [1000, 2000, 5000] });
};
