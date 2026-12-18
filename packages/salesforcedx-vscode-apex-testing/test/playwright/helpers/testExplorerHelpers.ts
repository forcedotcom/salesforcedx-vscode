/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Locator, type Page } from '@playwright/test';
import {
  activeQuickInputTextField,
  executeCommandWithCommandPalette,
  hasTitle,
  openCommandPalette,
  QUICK_INPUT_LIST_ROW,
  TEST_EXPLORER_PANEL,
  TEST_EXPLORER_TREE_ITEM,
  verifyNoTestRunInProgress,
  waitForRunApexTestsProgressNotificationGone,
  webviewActiveFrame
} from '@salesforce/playwright-vscode-ext';
import { messages } from '../../../src/messages/i18n';

import { TEST_RUN_TIMEOUT } from '../constants';

export const waitForApexTestRuns = async (page: Page): Promise<void> => {
  await page.getByRole('tab', { name: 'Apex Test Runs', selected: true }).waitFor({ timeout: TEST_RUN_TIMEOUT });
  await waitForRunApexTestsProgressNotificationGone(page, { timeout: TEST_RUN_TIMEOUT });
  const view = await webviewActiveFrame(page, hasTitle('Apex Test Runs'));
  await expect(view.getByRole('button', { name: 'View Report' })).toBeVisible({ timeout: TEST_RUN_TIMEOUT });
};

export const openCompletedTestResults = async (page: Page): Promise<void> => {
  await waitForApexTestRuns(page);
  await page.getByRole('tab', { name: 'Test Results', exact: true }).click();
};

export const TEST_RESULTS_PANEL = '[id="workbench.panel.testResults"]';
export const TEST_RESULT_MESSAGES_TREE = '[role="tree"][aria-label="Test Result Messages"]';
export const TEST_RESULT_MESSAGE_CONTENT = '.test-output-peek-message-container';
export const TEST_PASSED_ICON = '.codicon-testing-passed-icon';
const LOCAL_NAMESPACE_LABEL = messages.test_explorer_local_namespace_label;
const UNPACKAGED_METADATA_LABEL = messages.test_explorer_unpackaged_metadata_label;

// Built-in VS Code commands triggered via the Command Palette.
const CMD_FOCUS_TEST_EXPLORER = 'Testing: Focus on Test Explorer View';
const CMD_REFRESH_TESTS = 'Test: Refresh Tests';
export const CMD_RUN_ALL_TESTS = 'Test: Run All Tests';
export const CMD_TOGGLE_MAXIMIZED_PANEL = 'View: Toggle Maximized Panel';

// Test Controller ID matches `TEST_CONTROLLER_ID` in `src/views/testController.ts`.
const APEX_TEST_CONTROLLER_ID = 'sf.apex.testController';
export const STALE_FILTER_TAG = `@${APEX_TEST_CONTROLLER_ID}:stale`;
export const STALE_AUTOCOMPLETE_OPTION = `${APEX_TEST_CONTROLLER_ID}:stale`;

/**
 * Expands a tree row in the Test Explorer. The 400ms settle window matches the working pattern from prior test history (CI runs with
 * this pattern reliably reach the expanded state — see [run](https://github.com/forcedotcom/salesforcedx-vscode/actions/runs/26587894571)).
 */
export const expandTreeRow = async (panel: Locator, rowLabel: string): Promise<void> => {
  const row = panel.locator(TEST_EXPLORER_TREE_ITEM).filter({ hasText: rowLabel });
  await row.waitFor({ state: 'visible', timeout: 15_000 });
  const twistie = row.locator('.monaco-tl-twistie');

  const isExpanded = async (): Promise<boolean> => {
    try {
      const collapsed = await twistie.evaluate(el => el.classList.contains('collapsed'));
      return !collapsed;
    } catch {
      return false;
    }
  };

  if (await isExpanded()) {
    return;
  }

  try {
    await expect(twistie).toBeVisible({ timeout: 5000 });
    await twistie.click();
    await new Promise(resolve => setTimeout(resolve, 400));
  } catch {
    // continue
  }
};

const expandNamespaceAndPackage = async (panel: Locator): Promise<void> => {
  await expandTreeRow(panel, LOCAL_NAMESPACE_LABEL);
  await panel
    .locator(TEST_EXPLORER_TREE_ITEM)
    .filter({ hasText: UNPACKAGED_METADATA_LABEL })
    .waitFor({ state: 'visible', timeout: 10_000 });
  await expandTreeRow(panel, UNPACKAGED_METADATA_LABEL);
};

/**
 * Triggers `Test: Refresh Tests` and waits for the tree to repopulate.
 * Discovery clears and rebuilds the tree asynchronously after the command returns
 * — on Windows this gap is long enough that the empty-state ("No tests have been
 * found...") renders and any follow-up tree interaction times out.
 */
export const refreshTestsAndWaitForRebuild = async (page: Page, panel: Locator): Promise<void> => {
  await executeCommandWithCommandPalette(page, CMD_REFRESH_TESTS);
  await panel
    .getByText(LOCAL_NAMESPACE_LABEL)
    .first()
    .waitFor({ state: 'hidden', timeout: 2000 })
    .catch(() => {});
  await expect(panel.getByText(LOCAL_NAMESPACE_LABEL)).toBeVisible({ timeout: 60_000 });
};

export const openTestExplorerAndDiscover = async (page: Page): Promise<Locator> => {
  await executeCommandWithCommandPalette(page, CMD_FOCUS_TEST_EXPLORER);
  const panel = page.locator(TEST_EXPLORER_PANEL);
  await panel.waitFor({ state: 'visible', timeout: 10_000 });
  await refreshTestsAndWaitForRebuild(page, panel);
  await expandNamespaceAndPackage(panel);
  return panel;
};

/**
 * Runs all tests via the command palette and waits until the Test Results panel
 * shows a pass-rate summary and the TestRun has ended. The Test Results panel shows "Pass Rate" / "Tests Ran"
 * statistics once a run completes; the prior `/passed|Passed/i` text match never
 * matched (only aria-labels carry "(Passed)") and caused the test to hang to timeout.
 */
export const runAllTestsAndWaitForCompletion = async (page: Page, timeout: number): Promise<void> => {
  await executeCommandWithCommandPalette(page, CMD_RUN_ALL_TESTS);
  await openCompletedTestResults(page);
  await expect(page.getByText(/Pass Rate/i)).toBeVisible({ timeout });
  try {
    await verifyNoTestRunInProgress(page);
  } catch (err) {
    // TEMP DIAGNOSTIC (remove once root-caused): a 30s timeout bump here didn't help — confirmed via
    // CI that this genuinely never clears within 30s, not a brief settling lag. An earlier version of
    // this diagnostic filtered the palette by the generic '>Test:' prefix, which returned a loosely
    // MRU-ranked top-N list that didn't actually prove whether the real check's exact-name query
    // ('>Test: Cancel Test Run') would find it too — not an apples-to-apples comparison. Use the same
    // exact filter the real check uses this time.
    await openCommandPalette(page);
    await activeQuickInputTextField(page).fill('>Test: Cancel Test Run');
    const rows = await page.locator(QUICK_INPUT_LIST_ROW).allTextContents();
    console.log('[diag:cancel-test-run-exact-filter]', JSON.stringify(rows));
    await page.keyboard.press('Escape');
    throw err;
  }
};

/**
 * Expands the "Apex Test Suites" section and the named suite within it.
 */
export const expandApexTestSuite = async (panel: Locator, suiteName: string): Promise<void> => {
  await expandTreeRow(panel, messages.apex_test_suites_parent_text);
  await panel
    .locator(TEST_EXPLORER_TREE_ITEM)
    .filter({ hasText: suiteName })
    .waitFor({ state: 'visible', timeout: 15_000 });
  await expandTreeRow(panel, suiteName);
};

/**
 * Returns the text content of all immediate children of the named suite in the tree.
 * Uses the flat DOM list structure: children are subsequent rows with a deeper aria-level.
 */
export const getSuiteChildrenText = async (panel: Locator, suiteName: string): Promise<string[]> =>
  panel.evaluate(
    (panelEl, args) => {
      const items = Array.from(panelEl.querySelectorAll(args.treeItemSel));
      const suiteIdx = items.findIndex(el => el.textContent?.includes(args.suiteName));
      if (suiteIdx === -1) return [];
      const suiteLevel = parseInt(items[suiteIdx].getAttribute('aria-level') ?? '0', 10);
      const children: string[] = [];
      for (let i = suiteIdx + 1; i < items.length; i++) {
        const level = parseInt(items[i].getAttribute('aria-level') ?? '0', 10);
        if (level <= suiteLevel) break;
        children.push(items[i].textContent?.trim() ?? '');
      }
      return children;
    },
    { suiteName, treeItemSel: TEST_EXPLORER_TREE_ITEM }
  );

/**
 * Test Explorer tree row by display name. The Test Explorer renders rows as ARIA treeitems
 * whose accessible name embeds the display label, so getByRole('treeitem', { name: ... })
 * matches a class or method node by substring.
 */
export const findTestExplorerItem = (pageOrPanel: Page | Locator, name: string): Locator =>
  pageOrPanel.getByRole('treeitem', { name }).first();

/**
 * Hovers a Test Explorer tree row to reveal inline actions, then clicks the named action
 * (e.g. `Run Test`, `Debug Test`). VS Code renders inline actions with the action label as
 * `aria-label`; the underlying ARIA role differs between desktop and web (`link` vs `button`),
 * so we match on aria-label rather than role.
 */
export const clickTreeItemAction = async (treeItem: Locator, actionLabel: string): Promise<void> => {
  await treeItem.hover();
  const action = treeItem.locator(`[aria-label="${actionLabel}"]`).first();
  await action.waitFor({ state: 'visible', timeout: 10_000 });
  await action.click();
};
