/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  clearFilter,
  createAndDeployApexTestClass,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  focusAndTypeInFilter,
  recordTestSteps,
  setupNonTrackingOrgAndAuth,
  verifyCommandExists,
  verifyNoTestRunInProgress
} from '@salesforce/playwright-vscode-ext';
import { sharedTest as test } from '../fixtures';
import { TEST_RUN_TIMEOUT, TEST_SETUP_TIMEOUT } from '../constants';
import {
  TEST_RESULTS_TAB,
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
      // Apex does not guarantee method order; any passing method must appear before the terminal snapshot.
      await expect(
        panel
          .getByRole('treeitem', { name: /keepsRunActive\d+/i })
          .filter({ has: page.locator(TEST_PASSED_ICON) })
          .first(),
        'a completed method updates before the terminal snapshot'
      ).toBeVisible({ timeout: 60_000 });
      await verifyCommandExists(page, 'Test: Cancel Test Run');
      await clearFilter(page);
    });

    await test.step('verify the authoritative failure, clickable source location, and run completion', async () => {
      await page.locator(TEST_RESULTS_TAB).click();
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
  });
});
