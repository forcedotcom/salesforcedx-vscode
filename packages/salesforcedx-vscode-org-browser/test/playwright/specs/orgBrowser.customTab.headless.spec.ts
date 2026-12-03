/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { test } from '../fixtures';
import { expect } from '@playwright/test';
import { clickRetrieveButton, OrgBrowserPage } from '../pages/orgBrowserPage';
import {
  closeWelcomeTabs,
  createDreamhouseOrg,
  ensureSecondarySideBarHidden,
  TAB,
  upsertScratchOrgAuthFieldsToSettings,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import { overwriteAndWaitForCompletion, retrieveAndHandleOverwrite } from '../pages/notifications';
import { RETRIEVE_TIMEOUT_MS } from '../constants';

test.setTimeout(RETRIEVE_TIMEOUT_MS);

test.beforeEach(async ({ page }) => {
  const createResult = await createDreamhouseOrg();
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await upsertScratchOrgAuthFieldsToSettings(page, createResult, () => orgBrowserPage.waitForProject());
  await ensureSecondarySideBarHidden(page);
});

test('Org Browser - CustomTab retrieval: custom-tab headless: retrieve Broker__c tab', async ({ page, recordFlow }) => {
  const orgBrowserPage = new OrgBrowserPage(page);

  await recordFlow('retrieve-tab', async () => {
    await test.step('open Org Browser', async () => {
      await orgBrowserPage.openOrgBrowser();
    });

    await test.step('find CustomTab type', async () => {
      const locator = await orgBrowserPage.findMetadataType('CustomTab');
      await locator.hover();
      // Expected structure: treeitem at level 1 with toolbar containing both Refresh Type and Retrieve Metadata buttons
      await expect(locator).toHaveRole('treeitem');
      await expect(locator).toHaveAttribute('aria-level', '1');
      await expect(locator.locator('[aria-label="Refresh Type"]')).toBeVisible();
      await expect(locator.locator('[aria-label="Retrieve Metadata"]')).toBeVisible();
    });

    const brokerItem = await test.step('expand CustomTab and locate Broker__c', async () => {
      await orgBrowserPage.expandFolder('CustomTab');
      const item = await orgBrowserPage.getMetadataItem('CustomTab', 'Broker__c');
      await item.hover();
      // Wait for toolbar buttons before checking the item structure
      await expect(
        item.locator('.action-label[aria-label="Retrieve Metadata"]').first(),
        'Retrieve button should be visible'
      ).toBeVisible({ timeout: 3000 });
      // Expected structure: treeitem at level 2 with toolbar containing Retrieve Metadata button (no Refresh Type button at item level)
      await expect(item).toHaveRole('treeitem');
      await expect(item).toHaveAttribute('aria-level', '2');
      await expect(item.locator('[aria-label="Retrieve Metadata"]')).toBeVisible();
      return item;
    });

    await test.step('trigger retrieval and observe progress', async () => {
      const clicked = await retrieveAndHandleOverwrite(
        page,
        () => clickRetrieveButton(brokerItem),
        /Overwrite\s+local\s+files\s+for\s+\d+\s+CustomTab\s*\?/i,
        RETRIEVE_TIMEOUT_MS
      );
      expect(clicked).toBe(true);
    });

    await test.step('wait for editor file to open (completion signal)', async () => {
      await orgBrowserPage.waitForFileToOpenInEditor(RETRIEVE_TIMEOUT_MS);
    });

    await test.step('verify editor is visible', async () => {
      const editorPart = page.locator('#workbench\\.parts\\.editor');
      await expect(editorPart).toBeVisible();
      const anyEditorTab = page.locator(TAB).first();
      await expect(anyEditorTab).toBeVisible();
      const brokerTab = page.getByRole('tab', { name: /Broker__c/i }).first();
      await expect(brokerTab).toBeVisible();
      // Expected structure: tab element that is selected, with accessible name containing "Broker__c.tab-meta.xml"
      await expect(brokerTab).toHaveRole('tab');
      await expect(brokerTab).toHaveAttribute('aria-selected', 'true');
      await expect(brokerTab).toHaveAccessibleName(/Broker__c\.tab-meta\.xml/);
    });

    await test.step('visual assertion: Broker__c shows filled circle', async () => {
      await expect(brokerItem.locator('div.custom-view-tree-node-item-icon')).toContainClass('codicon-pass-filled');
      // Expected structure: treeitem at level 2 with toolbar containing Retrieve Metadata button
      await expect(brokerItem).toHaveRole('treeitem');
      await expect(brokerItem).toHaveAttribute('aria-level', '2');
      await expect(brokerItem.locator('[aria-label="Retrieve Metadata"]')).toBeVisible();
    });

    await test.step('override confirmation for a single file', async () => {
      await overwriteAndWaitForCompletion(
        page,
        () => clickRetrieveButton(brokerItem),
        /Overwrite\s+local\s+files\s+for\s+\d+\s+CustomTab\s*\?/i,
        RETRIEVE_TIMEOUT_MS
      );
    });

    await test.step('download all customTabs from the type-level retrieve icon', async () => {
      const originalTabTexts = await page.locator(TAB).allTextContents();
      const typeLocator = await orgBrowserPage.findMetadataType('CustomTab');
      await overwriteAndWaitForCompletion(
        page,
        () => clickRetrieveButton(typeLocator),
        /Overwrite\s+local\s+files\s+for\s+\d+\s+CustomTab\s*\?/i,
        RETRIEVE_TIMEOUT_MS
      );

      // we didn't open any additional files on a "retrieve all"
      expect(await page.locator(TAB).allTextContents()).toEqual(originalTabTexts);
    });
  });
});
