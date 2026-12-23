/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect } from '@playwright/test';
import {
  closeWelcomeTabs,
  createDreamhouseOrg,
  ensureSecondarySideBarHidden,
  resetContainerWorkbench,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  upsertScratchOrgAuthFieldsToSettings,
  validateNoCriticalErrors,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import { OrgBrowserPage } from '../pages/orgBrowserPage';
import { isContainer, sharedTest as test } from '../fixtures';
import { normalizeOrgBrowserFilters } from './container/containerHelpers';

test.setTimeout(10 * 60 * 1000);

test.beforeEach(async ({ page }) => {
  const orgBrowserPage = new OrgBrowserPage(page);
  if (isContainer) {
    // Shared, persistent workbench: reset editors, notifications, and the persisted Org Browser
    // filter state rather than assuming a clean slate. No per-test org setup — the container's
    // boot-authed org is shared across the whole spec file.
    await resetContainerWorkbench(page);
    await normalizeOrgBrowserFilters(orgBrowserPage);
  } else {
    const createResult = await createDreamhouseOrg();
    await waitForVSCodeWorkbench(page);
    await closeWelcomeTabs(page);
    await upsertScratchOrgAuthFieldsToSettings(page, createResult, () => orgBrowserPage.waitForProject());
    await ensureSecondarySideBarHidden(page);
  }
});

test('Org Browser high-level validation: a few types from describe', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('browse-types', async () => {
    await orgBrowserPage.openOrgBrowser();
    await test.step('validate CustomObject', async () => {
      await orgBrowserPage.findMetadataType('CustomObject');
    });

    await test.step('validate StaticResource', async () => {
      // pick a node that will scroll a bit
      await orgBrowserPage.findMetadataType('StaticResource');
    });

    await test.step('CustomTab UI (not expanded)', async () => {
      const tabType = await orgBrowserPage.findMetadataType('CustomTab');
      await tabType.hover();
      await expect(tabType).toBeVisible();
      // Expected structure: treeitem at level 1 with toolbar containing both Refresh Type and Retrieve Metadata buttons
      await expect(tabType).toHaveRole('treeitem');
      await expect(tabType).toHaveAttribute('aria-level', '1');
      await expect(tabType.getByRole('button', { name: 'Refresh Type', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(tabType.getByRole('button', { name: 'Retrieve Metadata', exact: true })).toBeInViewport({
        ratio: 1
      });
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
