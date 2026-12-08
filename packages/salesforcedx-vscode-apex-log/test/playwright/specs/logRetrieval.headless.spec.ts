/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';

import {
  APEX_TRACE_FLAG_STATUS_BAR,
  closeEditor,
  closeWelcomeTabs,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  hasContent,
  executeCommandWithCommandPalette,
  NOTIFICATION_LIST_ITEM,
  removeAllDebugLevels,
  selectAll,
  setupConsoleMonitoring,
  setupMinimalOrgAndAuth,
  setupNetworkMonitoring,
  showExplorer,
  TAB,
  upsertSettings,
  validateNoCriticalErrors,
  verifyCommandExists,
  webviewActiveFrame
} from '@salesforce/playwright-vscode-ext';

import packageNls from '../../../package.nls.json';
import { isContainer, test } from '../fixtures';
import { waitForTraceFlagStatusBar } from '../helpers';

const LOG_POLL_INTERVAL_SETTING = 'salesforcedx-vscode-apex-log.logPollIntervalSeconds';

// Self-clean the org-global trace flag this spec creates, even if a step above failed. Matters most
// for container's one shared, persistent workbench, but harmless everywhere else.
test.afterEach(async ({ page }) => {
  await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsDeleteForCurrentUser']).catch(
    () => {}
  );
  await upsertSettings(page, { [LOG_POLL_INTERVAL_SETTING]: '30' }).catch(() => {});
});

test('Log retrieval: get logs, open folder', async ({ page, recordFlow }) => {
  test.setTimeout(180_000);
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);

  await test.step('setup org auth', async () => {
    // Container boots with the org already authed by the orchestrator; desktop/web must create it
    // (idempotently — reuses the shared org if already created) before this spec can hit real APIs.
    if (isContainer) {
      await closeWelcomeTabs(page);
    } else {
      await setupMinimalOrgAndAuth(page);
    }
    await ensureSecondarySideBarHidden(page);
    await upsertSettings(page, { [LOG_POLL_INTERVAL_SETTING]: '0' });
    await removeAllDebugLevels(page);
  });

  await test.step('turn on trace flag (SOAP execAnon no longer creates trace; logGet needs ApexLog records)', async () => {
    await verifyCommandExists(page, packageNls['apexLog.command.traceFlagsCreateForCurrentUser'], 30_000);

    // Clean up any existing trace flags first (in case previous test failed to clean up)
    const statusBar = page.locator(APEX_TRACE_FLAG_STATUS_BAR);
    const hasExistingTrace = await statusBar
      .filter({ hasText: /Tracing until/ })
      .isVisible()
      .catch(() => false);
    if (hasExistingTrace) {
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsDeleteForCurrentUser']);
      await waitForTraceFlagStatusBar(page, /No Tracing/);
    }

    // Now create the trace flag
    await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsCreateForCurrentUser']);
    await expect(page.locator(APEX_TRACE_FLAG_STATUS_BAR).filter({ hasText: /Tracing until/ })).toBeVisible({
      timeout: 60_000
    });
  });

  await test.step('generate log via execute anonymous apex', async () => {
    await verifyCommandExists(page, packageNls['apexLog.command.createAnonymousApexScript'], 30_000);
    await executeCommandWithCommandPalette(page, packageNls['apexLog.command.createAnonymousApexScript']);
    const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/apex/anonymous.apex"]`);
    await editor.waitFor({ state: 'visible', timeout: 15_000 });
    await editor.click();
    await editor.locator('.view-line').first().waitFor({ state: 'visible', timeout: 5000 });
    await selectAll(page);
    await page.keyboard.press('Delete');
    await page.keyboard.type("System.debug('logtest');");
    await executeCommandWithCommandPalette(page, packageNls['apexLog.command.executeDocument']);
    const successNotification = page
      .locator(NOTIFICATION_LIST_ITEM)
      .filter({ hasText: /executed successfully/i })
      .first();
    await expect(successNotification).toBeVisible({ timeout: 60_000 });
    const generatedLogTab = page.locator(TAB).filter({ hasText: /debug\.log/ });
    await expect(generatedLogTab).toBeVisible({ timeout: 10_000 });
    await expect(successNotification.getByRole('button', { name: /Open Log/i })).toHaveCount(0);
    await closeEditor(page);
    await expect(generatedLogTab).toBeHidden();
  });

  await recordFlow('retrieve-log', async () => {
    await test.step('filter and open saved and org logs from the panel', async () => {
      await verifyCommandExists(page, packageNls['apexLog.command.logView'], 30_000);
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.logView']);
      const panel = await webviewActiveFrame(page, hasContent('#apex-log-panel'), { timeout: 30_000 });
      await panel.getByRole('checkbox', { name: 'Live updates' }).uncheck();
      const filter = panel.getByRole('searchbox', { name: 'Filter logs' });
      await filter.fill('Anonymous Apex');
      await panel.getByRole('button', { name: 'Anonymous Apex', exact: true }).first().press('Enter');
      await expect(page.locator(TAB).filter({ hasText: /debug\.log/ })).toBeVisible({ timeout: 15_000 });
      await closeEditor(page);

      await page.getByRole('button', { name: packageNls['apexLog.command.logRefresh'] }).click();
      await filter.fill('In org');
      const orgRow = panel.getByRole('row').filter({ hasText: 'In org' }).first();
      await expect(orgRow).toBeVisible({ timeout: 30_000 });
      await orgRow.getByRole('button').click();
    });

    await test.step('verify log file opens in editor', async () => {
      await expect(page.locator(TAB).filter({ hasText: /\.log$/ })).toBeVisible({ timeout: 15_000 });
      const editor = page.locator(EDITOR_WITH_URI).first();
      await expect(editor).toContainText(/logtest|USER_DEBUG|DEBUG/, { timeout: 10_000 });
    });

    await test.step('open logs folder and verify explorer', async () => {
      // Ensure Explorer is visible (may already be open)
      const explorerHeading = page.getByRole('heading', { name: 'Explorer' }).first();
      const isExplorerVisible = await explorerHeading.isVisible().catch(() => false);
      if (!isExplorerVisible) {
        await showExplorer(page);
      }
      await expect(explorerHeading).toBeVisible({ timeout: 10_000 });
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.openLogsFolder']);
      await expect(page.locator('[id="workbench.view.explorer"]')).toBeVisible({ timeout: 10_000 });
    });

    await test.step('turn off trace flag', async () => {
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsDeleteForCurrentUser']);
      await waitForTraceFlagStatusBar(page, /No Tracing/);
    });
  });

  await validateNoCriticalErrors(test, consoleErrors, networkErrors);
});
