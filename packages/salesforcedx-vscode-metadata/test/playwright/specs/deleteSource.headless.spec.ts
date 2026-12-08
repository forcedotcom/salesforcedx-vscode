/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * Covers delete-from-project-and-org: creates a throwaway class, deploys it, then deletes it from
 * project + org, asserting completion from the "Deleted Source" output line and the file leaving the
 * explorer.
 *
 * Container: runs against the container's boot-authed org instead of a freshly created minimal org, so
 * the shared mounted fixture and seeded classes are untouched by this uniquely-named throwaway class.
 */

import { expect } from '@playwright/test';
import {
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  waitForVSCodeWorkbench,
  closeWelcomeTabs,
  createMinimalOrg,
  upsertScratchOrgAuthFieldsToSettings,
  upsertSettings,
  createApexClass,
  executeCommandWithCommandPalette,
  verifyCommandExists,
  validateNoCriticalErrors,
  ensureOutputPanelOpen,
  selectOutputChannel,
  clearOutputChannel,
  waitForOutputChannelText,
  clickModalDialogButton,
  ensureSecondarySideBarHidden,
  resetContainerWorkbench
} from '@salesforce/playwright-vscode-ext';
import { SourceTrackingStatusBarPage } from '../pages/sourceTrackingStatusBarPage';
import { waitForDeployProgressNotificationToAppear } from '../pages/notifications';
import { CORE_CONFIG_SECTION, DEPLOY_ON_SAVE_ENABLED } from '../../../src/constants';
import { messages } from '../../../src/messages/i18n';
import { DEPLOY_TIMEOUT } from '../../constants';
import { isContainer, sharedTest as test } from '../fixtures';
import { cleanupContainerApexClasses } from '../utils/containerCleanup';
import { recordMetadataFlow } from '../utils/recordMetadataFlow';

test.setTimeout(DEPLOY_TIMEOUT);

// Container-only: if the test fails before deleting its throwaway class itself, the class is deleted
// from the project and org after it so it doesn't pile up on the shared workbench — see
// utils/containerCleanup.
const createdClasses: string[] = [];

if (isContainer) {
  test.beforeEach(async ({ page }) => {
    await resetContainerWorkbench(page);
  });
  test.afterEach(() => {
    cleanupContainerApexClasses(createdClasses.splice(0));
  });
}

test('Delete Source: deletes file from project and org via command palette', async ({ page }, testInfo) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);

  let className: string;
  const statusBarPage = new SourceTrackingStatusBarPage(page);
  // Local-change count before this spec's class exists: 0 on desktop's fresh project, non-zero on the
  // container, whose fixture components aren't deployed to its boot org (5 on a fresh org) and where
  // earlier specs on the shared workbench can leave more.
  let baselineLocal: number;

  await test.step('setup', async () => {
    // The container's fixture already awaited the workbench, and its boot org is already authed.
    const createResult = isContainer ? undefined : await createMinimalOrg();
    if (!isContainer) {
      await waitForVSCodeWorkbench(page);
    }
    await closeWelcomeTabs(page);
    await ensureSecondarySideBarHidden(page);
    if (createResult) {
      await upsertScratchOrgAuthFieldsToSettings(page, createResult);
    }

    await statusBarPage.waitForVisible(120_000);

    if (!isContainer) {
      // Disable deploy-on-save to control when deploys happen
      await upsertSettings(page, { [`${CORE_CONFIG_SECTION}.${DEPLOY_ON_SAVE_ENABLED}`]: 'false' });
    }
    baselineLocal = (await statusBarPage.getCounts()).local;

    // Wait for core commands to be available
    await verifyCommandExists(page, 'SFDX: Create Apex Class', 30_000);
  });

  await test.step('create and deploy apex class', async () => {
    className = `DeleteSourceTest${Date.now()}`;
    createdClasses.push(className);
    await createApexClass(page, className);

    // Focus the freshly created class and wait until the palette deploy command is contributed for
    // it. The editor context keys (sf:in_package_directories) settle a beat after the file opens, so
    // deploying immediately can miss the "SFDX: Deploy This Source to Org" palette entry.
    const createdEditor = page.locator(`[data-uri*="${className}.cls"]`).first();
    await createdEditor.waitFor({ state: 'visible', timeout: 15_000 });
    await createdEditor.click();
    await verifyCommandExists(page, messages.deploy_this_source_text, 60_000);

    // Verify local count increments
    await statusBarPage.waitForCounts({ local: baselineLocal + 1 }, 60_000);

    // Prepare output channel
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Salesforce Metadata', 60_000);
    await clearOutputChannel(page);

    // Deploy the class first so it exists in the org
    await executeCommandWithCommandPalette(page, messages.deploy_this_source_text);

    const deployingNotification = await waitForDeployProgressNotificationToAppear(page, 30_000);
    await expect(deployingNotification).not.toBeVisible({ timeout: DEPLOY_TIMEOUT });
    await waitForOutputChannelText(page, { expectedText: 'Deployed Source', timeout: DEPLOY_TIMEOUT });

    // Verify local count returns to the baseline
    await statusBarPage.waitForCounts({ local: baselineLocal }, 60_000);
  });

  await recordMetadataFlow(page, testInfo, 'delete-source', async () => {
    await test.step('delete source file from project and org', async () => {
      // File should already be open from createApexClass step

      // Verify file is visible in explorer before deletion
      const explorerFileBefore = page
        .locator('[role="treeitem"]')
        .filter({ hasText: new RegExp(`${className}\\.cls$`, 'i') });
      await expect(explorerFileBefore.first()).toBeVisible();

      // Clear output so deploy output from step 1 doesn't match delete assertions
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Salesforce Metadata', 60_000);
      await clearOutputChannel(page);

      // Querying the output channel above can shift focus off the class editor; the Delete command's
      // when-clause needs it active, so re-focus before invoking the palette.
      await page.locator(`[data-uri*="${className}.cls"]`).first().click();

      // Execute delete command via command palette
      await executeCommandWithCommandPalette(page, messages.delete_source_text);

      // Wait for the destructive confirmation modal
      const deleteConfirmation = page.locator('.monaco-dialog-box, .dialog-shadow').first();
      await expect(deleteConfirmation).toBeVisible({ timeout: 10_000 });
      await expect(deleteConfirmation).toContainText(messages.delete_source_confirmation_message);

      // Click "Delete Source" button to confirm
      await clickModalDialogButton(page, messages.confirm_delete_source_button_text);

      // Wait for delete operation to complete via output channel
      await waitForOutputChannelText(page, { expectedText: 'Deleting', timeout: 30_000 });

      await waitForOutputChannelText(page, { expectedText: 'Deleted Source', timeout: DEPLOY_TIMEOUT });

      // Verify file is no longer visible in explorer
      // Wait for file to disappear - use longer timeout for desktop explorer refresh
      await expect(async () => {
        expect(
          await page
            .locator('[role="treeitem"]')
            .filter({ hasText: new RegExp(`${className}\\.cls$`, 'i') })
            .count(),
          `File ${className}.cls should not be in explorer`
        ).toBe(0);
      }).toPass({ timeout: 60_000 });
      // The test deleted it from the project and org itself; only clean up if it fails before this point.
      createdClasses.length = 0;
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
