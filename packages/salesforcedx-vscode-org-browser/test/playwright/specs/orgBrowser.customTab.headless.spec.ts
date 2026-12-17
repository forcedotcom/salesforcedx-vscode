/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { test } from '../fixtures';
import { expect, type Page } from '@playwright/test';
import { Org } from '@salesforce/core';
import { clickRetrieveButton, OrgBrowserPage } from '../pages/orgBrowserPage';
import {
  closeWelcomeTabs,
  createDreamhouseOrg,
  DREAMHOUSE_ORG_ALIAS,
  ensureSecondarySideBarHidden,
  TAB,
  upsertScratchOrgAuthFieldsToSettings,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import { overwriteAndWaitForCompletion, waitForSuccessfulRetrieve } from '../pages/notifications';
import { RETRIEVE_TIMEOUT_MS } from '../constants';

const BROKER_TAB_FULL_NAME = 'Broker__c';
const OVERWRITE_CUSTOM_TABS = /Overwrite\s+local\s+files\s+for\s+\d+\s+CustomTab\s*\?/i;
const outputPanel = (page: Page) => page.locator('[id="workbench.panel.output"]');

const clearRetrieveOutput = async (page: Page): Promise<void> => {
  await page.getByRole('toolbar', { name: 'Output actions' }).getByRole('button', { name: 'Clear Output' }).click();
  await expect(outputPanel(page).locator('.view-lines')).toHaveText(/^\s*$/);
};

test.setTimeout(RETRIEVE_TIMEOUT_MS);

test.beforeEach(async ({ page }) => {
  const createResult = await createDreamhouseOrg();
  await test.step(`verify seed: CustomTab ${BROKER_TAB_FULL_NAME} in ${DREAMHOUSE_ORG_ALIAS}`, async () => {
    const org = await Org.create({ aliasOrUsername: DREAMHOUSE_ORG_ALIAS });
    const tabs = await org.getConnection(createResult.instanceApiVersion).metadata.list({ type: 'CustomTab' });
    expect(
      tabs.map(tab => tab.fullName),
      `Scratch org ${DREAMHOUSE_ORG_ALIAS} is missing CustomTab ${BROKER_TAB_FULL_NAME}`
    ).toContain(BROKER_TAB_FULL_NAME);
  });
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await upsertScratchOrgAuthFieldsToSettings(page, createResult, () => orgBrowserPage.waitForProject());
  await ensureSecondarySideBarHidden(page);
});

test('Org Browser - CustomTab retrieval: custom-tab headless: retrieve Broker__c tab', async ({ page, recordFlow }) => {
  const orgBrowserPage = new OrgBrowserPage(page);

  await recordFlow('retrieve-tab', async () => {
    await test.step('open Output before retrieving', async () => {
      // Retrieving one item can focus its editor and dismiss a command palette in flight.
      if (!(await outputPanel(page).isVisible())) {
        if (process.platform === 'linux') {
          await page.keyboard.press('Control+k');
          await page.keyboard.press('Control+h');
        } else {
          await page.keyboard.press('ControlOrMeta+Shift+u');
        }
      }
      await expect(outputPanel(page)).toBeVisible();
    });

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
      const item = await orgBrowserPage.getMetadataItem('CustomTab', BROKER_TAB_FULL_NAME);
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

    await test.step('retrieve Broker__c and verify retrieve status', async () => {
      await clickRetrieveButton(brokerItem);
      await waitForSuccessfulRetrieve(page, RETRIEVE_TIMEOUT_MS);
    });

    await test.step('verify the retrieved file opened in the editor', async () => {
      const brokerTab = page.getByRole('tab', { name: `${BROKER_TAB_FULL_NAME}.tab-meta.xml` }).first();
      await expect(brokerTab).toBeVisible({ timeout: RETRIEVE_TIMEOUT_MS });
      // Expected structure: tab element that is selected, with accessible name containing "Broker__c.tab-meta.xml"
      await expect(brokerTab).toHaveRole('tab');
      await expect(brokerTab).toHaveAttribute('aria-selected', 'true');
      await expect(brokerTab).toHaveAccessibleName(/Broker__c\.tab-meta\.xml/);
    });

    const localBrokerItem = await test.step('verify tree refresh: Broker__c is marked present locally', async () => {
      // Resizing Output to read the log can scroll the virtualized tree away from this row.
      await orgBrowserPage.findMetadataType('CustomTab');
      const item = await orgBrowserPage.getMetadataItem('CustomTab', BROKER_TAB_FULL_NAME);
      await expect(item.locator('div.custom-view-tree-node-item-icon')).toContainClass('codicon-pass-filled');
      // Expected structure: treeitem at level 2 with toolbar containing Retrieve Metadata button
      await expect(item).toHaveRole('treeitem');
      await expect(item).toHaveAttribute('aria-level', '2');
      await item.hover();
      await expect(item.locator('[aria-label="Retrieve Metadata"]')).toBeVisible();
      return item;
    });

    await test.step('confirm Broker__c overwrite and verify retrieve status', async () => {
      await overwriteAndWaitForCompletion(
        page,
        () => clickRetrieveButton(localBrokerItem),
        OVERWRITE_CUSTOM_TABS,
        RETRIEVE_TIMEOUT_MS,
        clearRetrieveOutput
      );
    });

    const originalTabTexts = await page.locator(TAB).allTextContents();
    await test.step('confirm type-level CustomTab overwrite and verify retrieve status', async () => {
      const typeLocator = await orgBrowserPage.findMetadataType('CustomTab');
      await overwriteAndWaitForCompletion(
        page,
        () => clickRetrieveButton(typeLocator),
        OVERWRITE_CUSTOM_TABS,
        RETRIEVE_TIMEOUT_MS,
        clearRetrieveOutput
      );
    });

    await test.step('verify type-level retrieve opened no additional files', async () => {
      expect(await page.locator(TAB).allTextContents()).toEqual(originalTabTexts);
    });
  });
});
