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
  ensureOutputPanelOpen,
  ensureSecondarySideBarHidden,
  focusAndTypeInFilter,
  selectOutputChannel,
  setupNonTrackingOrgAndAuth,
  verifyCommandExists,
  verifyNoTestRunInProgress,
  waitForOutputChannelText
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { sharedTest as test } from '../fixtures';
import { TEST_RUN_TIMEOUT, TEST_SETUP_TIMEOUT } from '../constants';
import { createApexTestSuiteViaPalette } from '../helpers/apexTestSuiteHelpers';
import {
  TEST_RESULTS_TAB,
  TEST_RESULT_MESSAGES_TREE,
  TEST_RESULT_MESSAGE_CONTENT,
  clickTreeItemAction,
  expandApexTestSuite,
  expandTreeRow,
  findTestExplorerItem,
  openTestExplorerAndDiscover
} from '../helpers/testExplorerHelpers';

test('Test Explorer streams completed methods before final failure diagnostics', async ({ page }) => {
  test.setTimeout(TEST_SETUP_TIMEOUT + TEST_RUN_TIMEOUT);
  const suffix = Date.now();
  const fastClass = `LiveFast${suffix}`;
  const slowClass = `LiveSlow${suffix}`;
  const suiteName = `LiveSuite${suffix}`;

  await test.step('deploy a fast class and a still-running class in one suite', async () => {
    await setupNonTrackingOrgAndAuth(page);
    await ensureSecondarySideBarHidden(page);
    await createAndDeployApexTestClass(
      page,
      fastClass,
      [
        '@IsTest',
        `private class ${fastClass} {`,
        '  @IsTest static void completesBeforeRunEnds() { Assert.isTrue(true); }',
        '}'
      ].join('\n')
    );
    // Separate classes allow independent result commits; slow methods keep the run active.
    // Each method stays below Apex's per-test CPU limit; no Playwright timing sleeps.
    await createAndDeployApexTestClass(
      page,
      slowClass,
      [
        '@IsTest',
        `private class ${slowClass} {`,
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
    await createApexTestSuiteViaPalette(page, suiteName, [fastClass, slowClass]);
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Apex Testing');
    await waitForOutputChannelText(page, { expectedText: `Ended ${packageNls.apex_test_suite_create_text}` });
  });

  await test.step('observe a passed method while the suite run remains active', async () => {
    const panel = await openTestExplorerAndDiscover(page);
    await focusAndTypeInFilter(page, suiteName);
    await expandApexTestSuite(panel, suiteName);
    await expandTreeRow(panel, slowClass);
    await clickTreeItemAction(findTestExplorerItem(page, suiteName), 'Run Test');
    await expect(
      findTestExplorerItem(page, 'keepsRunActive1'),
      'completed method updates before the terminal snapshot'
    ).toHaveAttribute('aria-label', /Passed/i, { timeout: TEST_RUN_TIMEOUT });
    await expect(
      findTestExplorerItem(page, 'failsWithSourceLocation'),
      'provisional failure stays running until final diagnostics'
    ).toHaveAttribute('aria-label', /Running/i);
    await verifyCommandExists(page, 'Test: Cancel Test Run');
    await clearFilter(page);
  });

  await test.step('verify the authoritative failure, clickable source location, and run completion', async () => {
    await verifyNoTestRunInProgress(page);
    await page.locator(TEST_RESULTS_TAB).click();
    const results = page.locator(TEST_RESULT_MESSAGES_TREE);
    const failedMethod = results.getByRole('treeitem', { name: 'failsWithSourceLocation', exact: true });
    await failedMethod.click();
    await failedMethod.press('ArrowRight');
    const message = results.getByRole('treeitem', { name: /Assertion Failed: authoritative live failure/ });
    await expect(message, 'one final diagnostic, not a stale provisional failure').toHaveCount(1, {
      timeout: TEST_RUN_TIMEOUT
    });
    await message.click();
    await expect(
      page.locator(TEST_RESULT_MESSAGE_CONTENT),
      'Test Results contains the final stack trace'
    ).toContainText(`${slowClass}.failsWithSourceLocation: line 6`, { timeout: TEST_RUN_TIMEOUT });
    // Do not dismiss or click any completion toast before the TestRun has ended.
    await message.hover();
    await message.locator('[aria-label="Go to Error"]').click();
    await expect(
      page.getByRole('tab', { name: new RegExp(`${slowClass}\\.cls`) }),
      'failure links to the deployed source'
    ).toBeVisible();
    await expect(
      page.locator('.statusbar-item').filter({ hasText: /Ln 6, Col 1/ }),
      'failure links to the assertion line'
    ).toBeVisible();
  });
});
