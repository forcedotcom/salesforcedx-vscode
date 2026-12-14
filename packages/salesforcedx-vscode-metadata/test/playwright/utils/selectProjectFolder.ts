/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import { QUICK_INPUT_WIDGET } from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ProjectTarget } from '../fixtures/projectTarget';

export const selectProjectFolder = async (
  page: Page,
  { dialogDir, dialogSep, hostDir }: ProjectTarget
): Promise<void> => {
  const quickInput = page.locator(QUICK_INPUT_WIDGET);
  // The picker is visible before it loads the initial directory. That load can reset the input's
  // selection during fill(), appending the target to the initial path. Wait for the folder listing.
  await expect(quickInput.getByRole('option', { name: '..', exact: true })).toBeVisible({ timeout: 15_000 });

  const input = quickInput.getByPlaceholder('Folder path', { exact: true });
  // A trailing separator tells VS Code to navigate into the directory, not highlight it in its parent.
  const expectedPath = `${dialogDir}${dialogSep}`;
  const escapedDialogDir = dialogDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const expectedDisplayedPath = new RegExp(`^${escapedDialogDir}[/\\\\]$`);
  // A child unique to this destination proves the picker loaded the new listing after fill().
  const childDir = await fs.mkdtemp(path.join(hostDir, 'picker-child-'));
  const childName = path.basename(childDir);
  const childOption = quickInput.getByRole('option', { name: childName, exact: true });
  try {
    await input.fill(expectedPath);
    await expect
      .poll(async () => ({ childListed: await childOption.isVisible(), displayedPath: await input.inputValue() }), {
        message: `Project folder picker should show ${expectedPath} and list ${childName}`,
        timeout: 15_000
      })
      .toEqual({ childListed: true, displayedPath: expect.stringMatching(expectedDisplayedPath) });

    await quickInput.getByRole('button', { name: 'Create Project', exact: true }).click();
  } finally {
    await fs.rmdir(childDir);
  }
};
