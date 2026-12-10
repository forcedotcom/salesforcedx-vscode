/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * Covers Install Package: posts a PackageInstallRequest and polls to success. Installs the publicly-
 * installable Electron theme package version (no installation key) by 04t id, so no org-specific/
 * private package is required.
 *
 * fixme (CONTAINER ONLY): installing changes the shared, persistent boot org. Keep disabled until
 * container runs can start with the package uninstalled.
 */

import { expect } from '@playwright/test';
import {
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  waitForVSCodeWorkbench,
  closeWelcomeTabs,
  createMinimalOrg,
  upsertScratchOrgAuthFieldsToSettings,
  executeCommandWithCommandPalette,
  validateNoCriticalErrors,
  ensureSecondarySideBarHidden,
  activeQuickInputTextField,
  activeQuickInputWidget,
  selectQuickInputOption,
  NOTIFICATION_LIST_ITEM,
  resetContainerWorkbench
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { messages } from '../../../src/messages/i18n';
import { isContainer, sharedTest as test } from '../fixtures';
import { recordMetadataFlow } from '../utils/recordMetadataFlow';

const ELECTRON_THEME_PACKAGE_VERSION_ID = '04t6A000002zgKSQAY';

if (isContainer) {
  test.beforeEach(async ({ page }) => {
    await resetContainerWorkbench(page);
  });
}

(isContainer ? test.fixme.bind(test) : test)(
  'Install Package: posts PackageInstallRequest and polls until success',
  async ({ page }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const consoleErrors = setupConsoleMonitoring(page);
    const networkErrors = setupNetworkMonitoring(page);

    await test.step('setup', async () => {
      if (isContainer) {
        // The containerTest fixture already awaited workbench readiness before handing over `page`.
        await closeWelcomeTabs(page);
        await ensureSecondarySideBarHidden(page);
      } else {
        const createResult = await createMinimalOrg();
        await waitForVSCodeWorkbench(page);
        await closeWelcomeTabs(page);
        await ensureSecondarySideBarHidden(page);
        await upsertScratchOrgAuthFieldsToSettings(page, createResult);
      }
    });

    await recordMetadataFlow(page, testInfo, 'install-package', async () => {
      await test.step('run Install Package and submit 04t', async () => {
        await executeCommandWithCommandPalette(page, packageNls.package_install_text);
        const idInput = activeQuickInputWidget(page);
        await idInput.waitFor({ state: 'visible', timeout: 30_000 });
        await page.keyboard.type(ELECTRON_THEME_PACKAGE_VERSION_ID);
        await page.keyboard.press('Enter');
      });

      await test.step('skip installation key', async () => {
        const keyInput = activeQuickInputWidget(page);
        // The ID input can still be visible before package verification finishes and opens the key prompt.
        await expect(keyInput.getByText(messages.package_install_key_prompt)).toBeVisible({ timeout: 30_000 });
        await activeQuickInputTextField(page).press('Enter');
        await keyInput.getByRole('option', { name: messages.package_install_poll_yes }).waitFor({
          state: 'visible',
          timeout: 30_000
        });
      });

      await test.step('select Yes to wait for completion', async () => {
        await selectQuickInputOption(page, messages.package_install_poll_yes, {
          quickInputVisibleTimeout: 30_000
        });
      });

      await test.step('success notification appears', async () => {
        const expectedMessage = messages.package_install_succeeded_message.replace(
          '%s',
          ELECTRON_THEME_PACKAGE_VERSION_ID
        );
        const notification = page.locator(NOTIFICATION_LIST_ITEM).filter({ hasText: expectedMessage }).first();
        await expect(notification, 'Package install success notification should be visible').toBeVisible({
          timeout: 5 * 60_000
        });
      });

      await validateNoCriticalErrors(test, consoleErrors, networkErrors);
    });
  }
);
