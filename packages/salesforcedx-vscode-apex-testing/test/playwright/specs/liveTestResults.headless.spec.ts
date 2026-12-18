/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  clearFilter,
  closeAllEditors,
  createAndDeployApexTestClass,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  focusAndTypeInFilter,
  hasTitle,
  recordTestSteps,
  setupNonTrackingOrgAndAuth,
  upsertSettings,
  verifyCommandExists,
  verifyNoTestRunInProgress,
  webviewActiveFrame
} from '@salesforce/playwright-vscode-ext';
import { sharedTest as test } from '../fixtures';
import { TEST_RUN_TIMEOUT, TEST_SETUP_TIMEOUT } from '../constants';
import {
  openCompletedTestResults,
  TEST_RESULTS_PANEL,
  TEST_RESULT_MESSAGES_TREE,
  TEST_RESULT_MESSAGE_CONTENT,
  TEST_PASSED_ICON,
  clickTreeItemAction,
  findTestExplorerItem,
  openTestExplorerAndDiscover
} from '../helpers/testExplorerHelpers';

test('Test Explorer streams completed methods before final failure diagnostics', async ({ page }, testInfo) => {
  test.setTimeout(TEST_SETUP_TIMEOUT + TEST_RUN_TIMEOUT);
  const testClassName = `LiveResults${Date.now()}`;

  await test.step('deploy slow passing methods and one failing method', async () => {
    await setupNonTrackingOrgAndAuth(page);
    await ensureSecondarySideBarHidden(page);
    await upsertSettings(page, {
      'salesforcedx-vscode-apex-testing.openApexTestRuns': 'always',
      'testing.automaticallyOpenTestResults': 'neverOpen'
    });
    // Slow methods keep the run active after the first passing method completes.
    // Each method stays below Apex's per-test CPU limit; no Playwright timing sleeps.
    await createAndDeployApexTestClass(
      page,
      testClassName,
      [
        '@IsTest',
        `private class ${testClassName} {`,
        '  @IsTest static void failsWithSourceLocation() {',
        '    Integer start = Limits.getCpuTime();',
        '    while (Limits.getCpuTime() - start < 4000) {}',
        "    Assert.isTrue(false, 'authoritative live failure');",
        '  }',
        ...[1, 2, 3, 4, 5].map(
          index =>
            `  @IsTest static void keepsRunActive${index}() { Integer start = Limits.getCpuTime(); while (Limits.getCpuTime() - start < 4000) {} }`
        ),
        '}'
      ].join('\n')
    );
  });

  await recordTestSteps(page, testInfo, 'stream-test-results', async () => {
    await test.step('observe a passed method while the class run remains active', async () => {
      await closeAllEditors(page);
      const panel = await openTestExplorerAndDiscover(page);
      await focusAndTypeInFilter(page, testClassName);
      const classRow = findTestExplorerItem(panel, testClassName);
      await classRow.click();
      await classRow.press('ArrowRight');
      await expect(
        findTestExplorerItem(panel, 'keepsRunActive1'),
        'org-wide method is visible before running'
      ).toBeVisible();
      await clickTreeItemAction(classRow, 'Run Test');
      const view = await webviewActiveFrame(page, hasTitle('Apex Test Runs'));
      await expect(view.getByRole('progressbar')).toBeVisible({ timeout: TEST_RUN_TIMEOUT });
      await expect(view.locator('.live-run-spinner')).toBeVisible();
      await expect(view.getByRole('button', { name: 'View Report' })).toBeHidden();
      const pending = view.getByRole('row').filter({ hasText: 'Awaiting result' }).first();
      await pending.getByRole('button', { name: new RegExp(testClassName) }).click();
      await expect(page.getByRole('tab', { name: new RegExp(`${testClassName}\\.cls`), selected: true })).toBeVisible();
      await expect(view.getByRole('progressbar')).toBeVisible();
      // Apex does not guarantee method order; any passing method must appear before the terminal snapshot.
      await expect(
        panel
          .getByRole('treeitem', { name: /keepsRunActive\d+/i })
          .filter({ has: page.locator(TEST_PASSED_ICON) })
          .first(),
        'a completed method updates before the terminal snapshot'
      ).toBeVisible({ timeout: 60_000 });
      await verifyCommandExists(page, 'Test: Cancel Test Run');
      await expect(view.getByRole('progressbar')).toBeVisible();
      await view.getByPlaceholder('Filter results').fill('keepsRunActive');
      await expect(view.getByRole('button', { name: 'View Report' })).toBeVisible({ timeout: TEST_RUN_TIMEOUT });
      await expect(view.getByRole('progressbar')).toBeHidden();
      await expect(view.locator('.live-run-spinner')).toBeHidden();
      await expect(view.getByPlaceholder('Filter results')).toHaveValue('keepsRunActive');
      await view.getByPlaceholder('Filter results').clear();
      await clearFilter(page);
    });

    await test.step('verify the authoritative failure, clickable source location, and run completion', async () => {
      await openCompletedTestResults(page);
      const panel = page.locator(TEST_RESULTS_PANEL);
      const results = panel.locator(TEST_RESULT_MESSAGES_TREE);
      const message = results.getByRole('treeitem', { name: /Assertion Failed: authoritative live failure/ });
      await expect(message, 'one final diagnostic, not a stale provisional failure').toHaveCount(1, {
        timeout: TEST_RUN_TIMEOUT
      });
      await message.click();
      await expect(
        panel.locator(TEST_RESULT_MESSAGE_CONTENT),
        'Test Results contains the final stack trace'
      ).toContainText(`${testClassName}.failsWithSourceLocation: line 6`, { timeout: TEST_RUN_TIMEOUT });
      await verifyNoTestRunInProgress(page);
      // Do not dismiss or click any completion toast before the TestRun has ended.
      const sourceTab = page.getByRole('tab', { name: new RegExp(`${testClassName}\\.cls`) });
      await sourceTab.click();
      // A single-message row is compressed and exposes Go to Test, not Go to Error.
      // Peek Output navigates to the failure location rather than the method declaration.
      await executeCommandWithCommandPalette(page, 'Test: Peek Output');
      await expect(sourceTab, 'failure opens the deployed source').toHaveAttribute('aria-selected', 'true');
      await sourceTab.click();
      await expect(
        page.locator('.statusbar-item').filter({ hasText: /Ln 6, Col 1/ }),
        'failure links to the assertion line'
      ).toBeVisible();
    });

    await test.step('show pass and fail icons in the full-width Apex Test Runs panel', async () => {
      await page.locator('a.action-label[aria-label="Apex Test Runs"]').click();
      const panel = page.locator('[id="workbench.view.extension.sf-apex-test-results"]');
      await expect(panel).toBeVisible();
      const view = await webviewActiveFrame(page, hasTitle('Apex Test Runs'));
      const failure = view.getByRole('row').filter({ hasText: `${testClassName}.failsWithSourceLocation` });
      await expect(failure.getByRole('button', { name: /^Failed/ })).toBeVisible();
      await expect(failure.locator('.result-icon')).toHaveCSS('mask-image', /codicons\/error\.svg/);
      const pass = view.getByRole('row').filter({ hasText: `${testClassName}.keepsRunActive1` });
      await expect(pass.getByText('Passed', { exact: true })).toBeVisible();
      await expect(pass.locator('.result-icon')).toHaveCSS('mask-image', /codicons\/pass\.svg/);
      await expect(view.getByRole('button', { name: 'View Report' })).toBeVisible();
      const copyReport = view.getByRole('button', { name: 'Copy Report' });
      await expect(copyReport.locator('.copy-icon')).toHaveCSS('mask-image', /slds\/copy\.svg/);
      await copyReport.press('Enter');
      await expect(view.getByText('Report copied', { exact: true })).toBeVisible();
      const recentRuns = view.getByRole('combobox', { name: 'Recent Runs' });
      await recentRuns.press('Space');
      await expect(view.getByRole('option', { name: /^Latest Run/ })).toBeVisible();
      await recentRuns.press('Escape');
      const editCoverage = view.getByRole('button', { name: 'Edit coverage threshold setting' });
      const editRuntime = view.getByRole('button', { name: 'Edit runtime threshold setting' });
      await expect(editCoverage).toBeHidden();
      await expect(editRuntime).toBeHidden();
      await expect(view.getByRole('tooltip')).toBeHidden();
      const filterHelp = view.getByRole('button', { name: 'About filtering results' });
      await view.getByPlaceholder('Filter results').press('Tab');
      await expect(filterHelp).toBeFocused();
      await expect(view.getByRole('tooltip')).toHaveText('Filter test names, covered components, or failure messages');
      await filterHelp.press('Escape');
      await expect(view.getByRole('tooltip')).toBeHidden();
      const coverageHelp = view.getByRole('button', { name: 'About class coverage' });
      await coverageHelp.focus();
      await expect(view.getByRole('tooltip')).toContainText('Green at 75% or higher');
      await expect(view.getByRole('tooltip')).toContainText('number of classes and triggers below the threshold');
      await coverageHelp.press('Tab');
      await expect(editCoverage).toBeFocused();
      await editCoverage.press('Escape');
      await expect(coverageHelp).toBeFocused();
      await expect(view.getByRole('tooltip')).toBeHidden();
      const runtimeHelp = view.getByRole('button', { name: 'About the runtime threshold' });
      await runtimeHelp.focus();
      await expect(view.getByRole('tooltip')).toHaveText('Runtime turns red above 5,000 ms.');
      await expect(editRuntime).toBeVisible();
      await runtimeHelp.press('Escape');
      await expect(view.getByRole('tooltip')).toBeHidden();
      const [panelBounds, tableBounds] = await Promise.all([
        panel.boundingBox(),
        view.getByRole('table').boundingBox()
      ]);
      expect(tableBounds?.width ?? 0).toBeGreaterThan((panelBounds?.width ?? 0) - 40);
    });
  });
});
