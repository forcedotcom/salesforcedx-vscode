/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  closeWelcomeTabs,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  prepareNoFolderOpenForPaletteTests,
  QUICK_INPUT_WIDGET,
  isDesktop,
  resetContainerWorkbench,
  saveScreenshot,
  selectQuickInputOption,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  validateNoCriticalErrors,
  verifyCommandExists
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import packageNls from '../../../package.nls.json';
import { isContainer, sharedProjectTargetTest as test } from '../fixtures';

const PROJECT_NAME = `TestProjectEmptyWindow${Date.now()}`;

// On Code Builder this runs in the test:container:nofolder phase, whose seeded workspace has no folder open.
if (isContainer) {
  test.beforeEach(async ({ page }) => {
    await resetContainerWorkbench(page);
  });
}

test.afterEach(({ projectTarget }) => {
  projectTarget.removeProject(PROJECT_NAME);
});

(isDesktop() || isContainer ? test : test.skip.bind(test))(
  'Create Project: standard project from empty window (no folder open)',
  async ({ page, projectTarget }) => {
    test.setTimeout(120_000);
    const consoleErrors = setupConsoleMonitoring(page);
    const networkErrors = setupNetworkMonitoring(page);

    await test.step('close workspace to empty window', async () => {
      if (isContainer) {
        // The containerTest fixture already awaited workbench readiness, and no folder is open.
        await closeWelcomeTabs(page);
        await ensureSecondarySideBarHidden(page);
      } else {
        await prepareNoFolderOpenForPaletteTests(page);
      }
      await saveScreenshot(page, 'createProjectEmptyWindow.01-empty-window.png');
    });

    await test.step('verify Create Project commands available', async () => {
      await verifyCommandExists(page, packageNls.project_generate_text, 120_000);
      await verifyCommandExists(page, packageNls.project_generate_with_manifest_text, 120_000);
    });

    await test.step('run Create Project, select Standard template', async () => {
      await executeCommandWithCommandPalette(page, packageNls.project_generate_text);
      await selectQuickInputOption(page, /Standard/, {
        quickInputVisibleTimeout: 30_000,
        optionVisibleTimeout: 15_000,
        retryTimeout: 60_000,
        timeout: 20_000
      });
      await saveScreenshot(page, 'createProjectEmptyWindow.02-standard-selected.png');
    });

    await test.step('enter project name', async () => {
      const quickInput = page.locator(QUICK_INPUT_WIDGET);
      await quickInput.waitFor({ state: 'visible', timeout: 30_000 });
      await page.keyboard.type(PROJECT_NAME);
      await saveScreenshot(page, 'createProjectEmptyWindow.03-name-entered.png');
      await page.keyboard.press('Enter');
    });

    await test.step('select folder in simple dialog', async () => {
      const quickInput = page.locator(QUICK_INPUT_WIDGET);
      await quickInput.waitFor({ state: 'visible', timeout: 15_000 });
      await saveScreenshot(page, 'createProjectEmptyWindow.04-folder-dialog.png');

      const input = quickInput.locator('input.input');
      const { dialogDir, dialogSep } = projectTarget;
      await input.fill(`${dialogDir}${dialogSep}`);

      await expect(quickInput.getByText('path does not exist')).not.toBeVisible({ timeout: 5000 });
      const escapedDialogDir = dialogDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
      await expect(input).toHaveValue(new RegExp(`${escapedDialogDir}[/\\\\]$`), { timeout: 5000 });
      await saveScreenshot(page, 'createProjectEmptyWindow.05-folder-path-set.png');

      const createButton = quickInput.getByRole('button', { name: 'Create Project' });
      await createButton.click();
    });

    await test.step('verify project files on disk', async () => {
      const projectDir = path.join(projectTarget.hostDir, PROJECT_NAME);

      await expect(async () => {
        await fs.access(path.join(projectDir, 'sfdx-project.json'));
      }).toPass({ timeout: 120_000 });

      await fs.access(path.join(projectDir, 'force-app'));
      await saveScreenshot(page, 'createProjectEmptyWindow.06-verified.png');
    });

    await test.step('verify the opened project initializes without a reload', async () => {
      await verifyCommandExists(page, packageNls.project_info_text, 60_000);
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  }
);
