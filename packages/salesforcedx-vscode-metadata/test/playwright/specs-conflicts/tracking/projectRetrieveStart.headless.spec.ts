/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { test } from '../../fixtures';
import {
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  waitForVSCodeWorkbench,
  closeWelcomeTabs,
  createMinimalOrg,
  upsertScratchOrgAuthFieldsToSettings,
  executeCommandWithCommandPalette,
  validateNoCriticalErrors,
  ensureOutputPanelOpen,
  selectOutputChannel,
  clearOutputChannel,
  waitForOutputChannelText,
  ensureSecondarySideBarHidden,
  WORKBENCH
} from '@salesforce/playwright-vscode-ext';
import { SourceTrackingStatusBarPage } from '../../pages/sourceTrackingStatusBarPage';
import packageNls from '../../../../package.nls.json';
import { RETRIEVE_TIMEOUT } from '../../../constants';
import { recordMetadataFlow } from '../../utils/recordMetadataFlow';

// Whole-project retrieve consumes every outstanding remote source-tracking change. Keep this test in
// the dedicated single-worker tracking suite so parallel metadata tests cannot mutate its scratch org.
test.setTimeout(RETRIEVE_TIMEOUT);
test('Project Retrieve Start: retrieves source from org', async ({ page }, testInfo) => {
  // Desktop has 60s timeout by default, but retrieve can take up to 4 minutes
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);

  let statusBarPage: SourceTrackingStatusBarPage;

  await test.step('setup minimal org', async () => {
    const createResult = await createMinimalOrg();
    await waitForVSCodeWorkbench(page);
    await closeWelcomeTabs(page);
    await ensureSecondarySideBarHidden(page);
    await upsertScratchOrgAuthFieldsToSettings(page, createResult);

    statusBarPage = new SourceTrackingStatusBarPage(page);
    await statusBarPage.waitForVisible(120_000);

    // Prepare output channel before triggering command
    await ensureOutputPanelOpen(page);
    await page.waitForTimeout(1000);
    await selectOutputChannel(page, 'Salesforce Metadata', 60_000);
    await clearOutputChannel(page);
    await page.locator(WORKBENCH).click();
  });

  await recordMetadataFlow(page, testInfo, 'retrieve-project', async () => {
    await test.step('retrieve source from org', async () => {
      // Execute retrieve via command palette
      await executeCommandWithCommandPalette(page, packageNls.project_retrieve_start_default_org_text);

      // Verify retrieve starts and completes via output channel
      // Source tracking counts may not update reliably in web mode, so use output verification
      await waitForOutputChannelText(page, { expectedText: 'Retrieving', timeout: 30_000 });

      await waitForOutputChannelText(page, { expectedText: 'Retrieved Source', timeout: RETRIEVE_TIMEOUT });
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
