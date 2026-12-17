/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { test } from '../fixtures';
import { expect } from '@playwright/test';
import { OrgBrowserPage } from '../pages/orgBrowserPage';
import {
  acceptNotification,
  activeQuickInputTextField,
  closeWelcomeTabs,
  createDreamhouseOrg,
  ensureSecondarySideBarHidden,
  upsertScratchOrgAuthFieldsToSettings,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';

test.setTimeout(600_000);

test.beforeEach(async ({ page }) => {
  const createResult = await createDreamhouseOrg();
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await upsertScratchOrgAuthFieldsToSettings(page, createResult, () => orgBrowserPage.waitForProject());
  await ensureSecondarySideBarHidden(page);
});

test('Org Browser retains an expanded custom object when a plain search matches one of its fields', async ({
  page,
  recordFlow
}) => {
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('search-fields', async () => {
    await orgBrowserPage.openOrgBrowser();

    // Keep Broker and its qualified field names in view without virtualized-tree type-ahead.
    await orgBrowserPage.applyTextFilter('/^CustomObject$/:/^Broker__c(\\.|$)/');
    await acceptNotification(page, /Search all \d+ metadata types in the org\?/, 'Use Loaded Results');
    const customObjects = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^CustomObject(,|$)/, level: 1 });
    const broker = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^Broker__c(,|$)/, level: 2 });
    const fields = orgBrowserPage.sidebar.getByRole('treeitem', { level: 3 });
    const email = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^Email__c( \||,|$)/, level: 3 });
    await orgBrowserPage.expandFolder('CustomObject', 1, broker);
    await orgBrowserPage.expandFolder('Broker__c', 2, email);
    // The virtualized viewport may omit siblings; aria-setsize covers the full field list.
    await expect(email).toHaveAttribute('aria-setsize', '7');
    await orgBrowserPage.fillTextFilter('Email');

    // Wait for the debounced live filter before closing the picker.
    await expect(email).toHaveAttribute('aria-setsize', '1');
    const input = activeQuickInputTextField(page);
    await expect(input).toHaveValue('Email');
    await input.press('Enter');
    await expect(input).toBeHidden();

    await expect(email).toHaveAttribute('aria-setsize', '1');
    await expect(fields.filter({ hasText: /Mobile_Phone__c|Phone__c|Picture__c/ })).toHaveCount(0);
    await expect(customObjects).toHaveAttribute('aria-expanded', 'true');
    await expect(broker).toHaveAttribute('aria-expanded', 'true');
    await expect(email).toBeVisible();
  });
});
