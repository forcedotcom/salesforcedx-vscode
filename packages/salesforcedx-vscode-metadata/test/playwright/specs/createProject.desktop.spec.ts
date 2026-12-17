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
  isDesktop,
  resetContainerWorkbench,
  selectQuickInputOption,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  validateNoCriticalErrors,
  verifyCommandExists,
  waitForVSCodeWorkbench,
  recordTestSteps
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import packageNls from '../../../package.nls.json';
import { isContainer, sharedProjectTargetTest as test } from '../fixtures';
import { enterProjectName } from '../utils/enterProjectName';
import { selectProjectFolder } from '../utils/selectProjectFolder';

const PROJECT_NAME = `TestProject${Date.now()}`;

// On Code Builder this runs in the test:container:noproject phase, whose seeded folder has no
// sfdx-project.json.
if (isContainer) {
  test.beforeEach(async ({ page }) => {
    await resetContainerWorkbench(page);
  });
}

test.afterEach(({ projectTarget }) => {
  projectTarget.removeProject(PROJECT_NAME);
});

(isDesktop() || isContainer ? test : test.skip.bind(test))(
  'Create Project: standard project via command palette',
  async ({ page, projectTarget }, testInfo) => {
    test.setTimeout(120_000);
    const consoleErrors = setupConsoleMonitoring(page);
    const networkErrors = setupNetworkMonitoring(page);

    await test.step('open a non-project workspace', async () => {
      // Salesforce Services requires a workspace folder. The fixture has no
      // sfdx-project.json, so project-generation commands remain eligible while
      // their shared dependency can activate normally.
      // The containerTest fixture already awaited workbench readiness before handing over `page`.
      if (!isContainer) {
        await waitForVSCodeWorkbench(page);
      }
      await closeWelcomeTabs(page);
      await ensureSecondarySideBarHidden(page);
      await expect(page.getByRole('tree', { name: /Files Explorer/i })).toBeVisible({ timeout: 30_000 });
    });

    await recordTestSteps(page, testInfo, 'create-project', async () => {
      await test.step('verify Create Project command available', async () => {
        await verifyCommandExists(page, packageNls.project_generate_text, 120_000);
      });

      await test.step('run Create Project, select Standard template', async () => {
        await executeCommandWithCommandPalette(page, packageNls.project_generate_text);
        await selectQuickInputOption(page, /Standard/, {
          quickInputVisibleTimeout: 30_000,
          optionVisibleTimeout: 15_000,
          retryTimeout: 60_000,
          timeout: 20_000
        });
      });

      await test.step('enter project name', () => enterProjectName(page, PROJECT_NAME));

      await test.step('verify and confirm the project destination', () => selectProjectFolder(page, projectTarget));

      await test.step('verify project files on disk', async () => {
        // Poll via host node:fs: on Code Builder the extension's trailing vscode.openFolder navigates the
        // page away, but this check doesn't depend on the page.
        const projectDir = path.join(projectTarget.hostDir, PROJECT_NAME);
        const projectFile = path.join(projectDir, 'sfdx-project.json');

        // Poll for sfdx-project.json (project generation may take a moment)
        await expect(() => fs.access(projectFile), `Expected project file at ${projectFile}`).toPass({
          timeout: 120_000
        });

        await fs.access(path.join(projectDir, 'force-app'));
      });

      if (!isContainer) {
        await test.step('verify the opened project initializes without a reload', async () => {
          await verifyCommandExists(page, packageNls.project_info_text, 60_000);
        });
      }

      await validateNoCriticalErrors(test, consoleErrors, networkErrors);
    });
  }
);
