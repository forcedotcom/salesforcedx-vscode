/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import { QUICK_INPUT_WIDGET } from '@salesforce/playwright-vscode-ext';
import type { ProjectTarget } from '../fixtures/projectTarget';

export const selectProjectFolder = async (page: Page, { dialogDir, dialogSep }: ProjectTarget): Promise<void> => {
  const quickInput = page.locator(QUICK_INPUT_WIDGET);
  // The picker is visible before it loads the initial directory. That load can reset the input's
  // selection during fill(), appending the target to the initial path. Wait for the folder listing.
  await expect(quickInput.getByRole('option', { name: '..', exact: true })).toBeVisible({ timeout: 15_000 });

  const input = quickInput.getByPlaceholder('Folder path', { exact: true });
  // A trailing separator tells VS Code to navigate into the directory, not highlight it in its parent.
  await input.fill(`${dialogDir}${dialogSep}`);
  await expect(quickInput.getByText('path does not exist')).not.toBeVisible({ timeout: 5000 });
  const escapedDialogDir = dialogDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  await expect(input).toHaveValue(new RegExp(`^${escapedDialogDir}[/\\\\]$`), { timeout: 5000 });

  await quickInput.getByRole('button', { name: 'Create Project', exact: true }).click();
};
