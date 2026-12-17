/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  executeCommandById,
  QUICK_INPUT_WIDGET,
  resetContainerWorkbench,
  recordTestSteps
} from '@salesforce/playwright-vscode-ext';
import { isContainer, sharedTest as test } from '../fixtures';

// No org setup on the container's shared, persistent workbench — it uses the boot (default) org, and
// editors/notifications are reset before each test rather than assuming a clean slate.
test.beforeEach(async ({ page }) => {
  if (isContainer) {
    await resetContainerWorkbench(page);
  }
});

test('an apex-replay launch activates the extension and prompts for a log file', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await recordTestSteps(page, testInfo, 'prompt-for-log-file', async () => {
    const filePicker = page.locator(QUICK_INPUT_WIDGET);
    // A single apex-replay config, so the workbench debug-start command runs it without a config picker;
    // its ${command:AskForLogFileName} opens the log-file quick-input. Execute by ID to avoid startup Chat
    // focus and duplicate Start Debugging controls.
    await executeCommandById(page, 'workbench.action.debug.start', {
      verifyExecution: () => expect(filePicker).toBeVisible({ timeout: 5000 })
    });
    await expect(filePicker.getByRole('textbox', { name: 'Folder path' })).toBeVisible();
    await expect(filePicker.getByRole('button', { name: 'OK' })).toBeVisible();
    // Dismiss without selecting, so no debug session starts.
    await page.keyboard.press('Escape');
    await expect(filePicker).not.toBeVisible({ timeout: 15_000 });
  });
});
