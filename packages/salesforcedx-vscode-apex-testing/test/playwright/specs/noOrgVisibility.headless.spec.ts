/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  executeCommandWithCommandPalette,
  expectOrgPickerStatusBar,
  showExplorer,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  validateNoCriticalErrors,
  verifyCommandDoesNotExist,
  isDesktop,
  recordTestSteps,
  waitForWorkspaceReady
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { isContainer, sharedNoOrgTest as noOrgTest } from '../fixtures';

(isDesktop() || isContainer ? noOrgTest : noOrgTest.skip.bind(noOrgTest))(
  'Apex Testing commands visibility when project is open but no org is connected',
  async ({ page }, testInfo) => {
    const consoleErrors = setupConsoleMonitoring(page);
    const networkErrors = setupNetworkMonitoring(page);

    await noOrgTest.step('verify a Salesforce project is open with no default org', async () => {
      await showExplorer(page);
      await waitForWorkspaceReady(page);
      await expectOrgPickerStatusBar(page, 'No Default Org Set');
    });

    await recordTestSteps(page, testInfo, 'no-org-commands', async () => {
      await noOrgTest.step('open the Apex Test Explorer walkthrough', async () => {
        // The palette contribution can be visible even when the extension fails to activate.
        await executeCommandWithCommandPalette(page, packageNls.apex_testing_walkthrough_open_command);
        await expect(
          page.getByRole('heading', { name: packageNls.apex_testing_walkthrough_title, exact: true, level: 2 }),
          'Apex Testing must activate and open its walkthrough'
        ).toBeVisible();
      });

      await noOrgTest.step('verify org-dependent commands are hidden', async () => {
        // Run Apex Tests requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_run_text);

        // Run Apex Test Suite requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_suite_run_text);

        // Create Apex Test Suite requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_suite_create_text);

        // Edit Apex Test Suite requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_suite_edit_text);

        // Re-Run Last Run Apex Test Class requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_last_class_run_text);

        // Re-Run Last Run Apex Test Method requires an org
        await verifyCommandDoesNotExist(page, packageNls.apex_test_last_method_run_text);
      });

      await validateNoCriticalErrors(noOrgTest, consoleErrors, networkErrors);
    });
  }
);
