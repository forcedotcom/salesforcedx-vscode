/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { test as webTest, type Page } from '@playwright/test';
import {
  activeQuickInputWidget,
  closeEditor,
  executeCommandWithCommandPalette,
  waitForQuickInputFirstOption
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { containerTest } from './containerFixtures';
import { desktopTest } from './desktopFixtures';

const isDesktop = process.env.VSCODE_DESKTOP === '1';
// Exported so a spec shared across desktop/web/container can branch on the one thing container
// genuinely can't share: its org is boot-authed by the orchestrator, so specs that need a real,
// freshly-created org locally (setupMinimalOrgAndAuth) must skip that step in container mode.
export const isContainer = process.env.VSCODE_CONTAINER === '1';

// Keep browser open on test failure when in debug mode
webTest.afterEach(async ({ page }, testInfo) => {
  if (process.env.DEBUG_MODE && testInfo.status !== 'passed') {
    console.log('\nDEBUG_MODE: Test failed - pausing to keep browser open.');
    console.log('Press Resume in Playwright Inspector or close browser to continue.');
    await page.pause();
  }
});

// Export the appropriate test based on environment (fixtures differ)
// expect is the same for both, so just re-export it directly
export const test = isDesktop ? desktopTest : isContainer ? containerTest : webTest;

export const openNamedQueryInBuilder = async (page: Page, name: string): Promise<void> => {
  await executeCommandWithCommandPalette(page, packageNls.soql_open_new_text_editor);
  const quickInput = activeQuickInputWidget(page);
  await quickInput.waitFor({ state: 'visible' });
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await waitForQuickInputFirstOption(page);
  await page.keyboard.press('Enter');

  const tabs = page.getByRole('tab', { name: `${name}.soql`, exact: true });
  await tabs.waitFor({ state: 'visible' });
  await page.getByRole('button', { name: packageNls.soql_builder_toggle }).click();
  const inactiveTab = tabs.and(page.getByRole('tab', { selected: false }));
  await inactiveTab.click();
  await closeEditor(page);
  await inactiveTab.waitFor({ state: 'detached' });
};
