/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect } from '@playwright/test';
import {
  acceptNotification,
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

test.setTimeout(600_000);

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

test('Org Browser - text filter: toolbar icon visible and swaps to filled state on commit', async ({
  page,
  recordFlow
}) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('filter-icon', async () => {
    await orgBrowserPage.openOrgBrowser();

    const filterButton = page.locator('[aria-label="Filter by Type/Component"]').first();
    await expect(filterButton, 'unfilled filter icon should be visible before any filter is set').toBeVisible({
      timeout: 10_000
    });

    await orgBrowserPage.applyTextFilter('ApexClass:');

    const activeFilterButton = page.locator('[aria-label="Edit Filter (active)"]').first();
    await expect(activeFilterButton, 'filled filter icon should appear when a filter is active').toBeVisible({
      timeout: 10_000
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: explicit type name filters tree after input closes', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('filter-type', async () => {
    await orgBrowserPage.openOrgBrowser();

    const beforeCount = await orgBrowserPage.getStableRootTypeCount();

    await orgBrowserPage.applyTextFilter('ApexClass:');
    if (isContainer) {
      // "Search all N metadata types" is a session-wide one-time offer
      // (MetadataTypeTreeProvider#discoveryOfferShown). orgBrowserTextFilterDreamhouse.container.spec.ts
      // runs earlier in this suite's one persistent extension host and already claims the offer without
      // accepting it, so it can never reappear here. Basic filtering applies independently of the offer —
      // skip straight to asserting the narrowed tree.
    } else {
      await acceptNotification(page, /Search all \d+ metadata types in the org\?/, 'Use Loaded Results');
    }

    const narrowedItems = orgBrowserPage.sidebar.getByRole('treeitem', { level: 1 });
    await orgBrowserPage.waitForRootTypeCount(1);
    await expect(narrowedItems.first()).toHaveAccessibleName(/^ApexClass/);
    expect(beforeCount).toBeGreaterThan(1);

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: Type:component filters expanded children', async ({ page, recordFlow }) => {
  // Dreamhouse-specific (Broker__c): the bare container boot org doesn't have this CustomObject.
  // Covered there instead by orgBrowserTextFilterDreamhouse.container.spec.ts, which switches the
  // shared session's default org to Dreamhouse first.
  test.skip(isContainer, 'Broker__c coverage moved to orgBrowserTextFilterDreamhouse.container.spec.ts');

  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('filter-component', async () => {
    await orgBrowserPage.openOrgBrowser();

    await orgBrowserPage.applyTextFilter('/^CustomObject$/:');
    const customObject = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^CustomObject(,|$)/, level: 1 });
    await expect(customObject).toHaveAttribute('aria-setsize', '1', { timeout: 30_000 });
    await orgBrowserPage.expandFolder('CustomObject', 1);
    const componentsBeforeLocator = orgBrowserPage.sidebar.getByRole('treeitem', { level: 2 });
    await expect(componentsBeforeLocator.first()).toBeVisible({ timeout: 10_000 });
    const componentsBefore = Number(await componentsBeforeLocator.first().getAttribute('aria-setsize'));
    expect(componentsBefore, 'CustomObject should initially contain multiple components').toBeGreaterThan(1);

    await orgBrowserPage.applyTextFilter('CustomObject:Broker__c');

    const broker = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^Broker__c(,|$)/, level: 2 });
    // Picker closure doesn't wait for metadata lookup or tree rendering.
    await expect(broker).toHaveAttribute('aria-setsize', '1', { timeout: 30_000 });
    await orgBrowserPage.expectCommittedTextFilter('CustomObject:Broker__c');
  });
});

test('Org Browser - text filter: unresolved type name empties the tree', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('unknown-type', async () => {
    await orgBrowserPage.openOrgBrowser();

    await orgBrowserPage.fillTextFilter('NotARealType:Whatever');

    await expect(orgBrowserPage.sidebar.getByRole('treeitem', { level: 1 })).toHaveCount(0, { timeout: 10_000 });

    await page.keyboard.press('Escape');

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: Escape closes the input and keeps the typed filter', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('escape-filter', async () => {
    await orgBrowserPage.openOrgBrowser();

    await orgBrowserPage.fillTextFilter('ApexClass:');
    // Wait for the LIVE (debounced) preview filter to actually land host-side before closing the
    // picker. onDidHide applies picker.value immediately on Escape with no debounce; closing right
    // after fill() (which only waits for the DOM value, not for that value's change message to reach
    // the extension host) races the host's still-stale picker.value. Confirming the live filter
    // already narrowed the tree first — the same thing the "unresolved type name" test above waits
    // on before its own Escape — removes that race.
    await orgBrowserPage.waitForRootTypeCount(1);
    await page.keyboard.press('Escape');

    await orgBrowserPage.waitForRootTypeCount(1);
    await expect(page.locator('[aria-label="Edit Filter (active)"]').first()).toBeVisible({ timeout: 10_000 });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: clearing the text and pressing Enter clears the filter', async ({
  page,
  recordFlow
}) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('clear-filter', async () => {
    await orgBrowserPage.openOrgBrowser();

    const beforeCount = await orgBrowserPage.getStableRootTypeCount();

    await orgBrowserPage.applyTextFilter('ApexClass:');

    const activeFilterButton = page.locator('[aria-label="Edit Filter (active)"]').first();
    await expect(activeFilterButton).toBeVisible({ timeout: 10_000 });

    await orgBrowserPage.applyTextFilter('');

    await expect(page.locator('[aria-label="Filter by Type/Component"]').first()).toBeVisible({ timeout: 10_000 });
    await orgBrowserPage.waitForRootTypeCount(beforeCount);

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: composes with an active showLocal/showOrg toggle', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('filter-with-toggle', async () => {
    await orgBrowserPage.openOrgBrowser();

    const hideLocalButton = page.locator('[aria-label="Hide Local Types"]').first();
    await expect(hideLocalButton).toBeVisible({ timeout: 10_000 });
    await hideLocalButton.click();
    await expect(page.locator('[aria-label="Show Local Types"]').first()).toBeVisible({ timeout: 10_000 });

    await orgBrowserPage.applyTextFilter('ApexClass:');

    const apexClass = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^ApexClass(,|$)/, level: 1 });
    await expect(apexClass).toHaveAttribute('aria-setsize', '1', { timeout: 10_000 });
    await expect(hideLocalButton).toBeHidden();
    await expect(page.locator('[aria-label="Show Local Types"]').first()).toBeVisible();
    await orgBrowserPage.expectCommittedTextFilter('ApexClass:');

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: wildcard type pattern Apex* matches multiple types', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('wildcard-type', async () => {
    await orgBrowserPage.openOrgBrowser();

    const beforeCount = await orgBrowserPage.getStableRootTypeCount();

    await orgBrowserPage.applyTextFilter('Apex*:');

    await expect(page.locator('[aria-label="Edit Filter (active)"]').first()).toBeVisible({ timeout: 10_000 });
    const items = orgBrowserPage.sidebar.getByRole('treeitem', { level: 1 }).filter({ visible: true });
    // Wait on the row itself: count/getAttribute round trips can consume the entire polling budget on Windows.
    await expect(items.first()).toHaveAccessibleName(/^Apex/, { timeout: 10_000 });
    const afterCount = Number(await items.first().getAttribute('aria-setsize'));
    expect(afterCount).toBeGreaterThan(1);
    expect(afterCount).toBeLessThan(beforeCount);

    // Virtualized trees may retain rows outside the current model. Assert only rendered rows.
    await Promise.all((await items.all()).map(item => expect(item).toHaveAccessibleName(/^Apex/)));
    await orgBrowserPage.expectCommittedTextFilter('Apex*:');

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: wildcard component pattern *Test* filters children', async ({ page, recordFlow }) => {
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('wildcard-component', async () => {
    await orgBrowserPage.openOrgBrowser();

    await orgBrowserPage.applyTextFilter('ApexClass:*Test*');

    await orgBrowserPage.expandFolder('ApexClass');
    const componentsLocator = orgBrowserPage.sidebar.getByRole('treeitem', { level: 2 });
    await expect(componentsLocator.first()).toBeVisible({ timeout: 10_000 });

    const count = await componentsLocator.count();
    expect(count).toBeGreaterThan(0);

    // All visible components should contain "Test"
    for (let i = 0; i < count; i++) {
      const item = componentsLocator.nth(i);
      await expect(item).toHaveAccessibleName(/Test/i);
    }

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});

test('Org Browser - text filter: combined wildcard *Object:*Broker* works', async ({ page, recordFlow }) => {
  // Dreamhouse-specific (Broker__c): see the skip note above.
  test.skip(isContainer, 'Broker__c coverage moved to orgBrowserTextFilterDreamhouse.container.spec.ts');

  const orgBrowserPage = new OrgBrowserPage(page);
  await recordFlow('combined-wildcard', async () => {
    await orgBrowserPage.openOrgBrowser();

    await orgBrowserPage.applyTextFilter('*Object:*Broker*');

    const customObject = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^CustomObject(,|$)/, level: 1 });
    await expect(customObject).toHaveAttribute('aria-setsize', '1', { timeout: 30_000 });

    await orgBrowserPage.expandFolder('CustomObject');
    const broker = orgBrowserPage.sidebar.getByRole('treeitem', { name: /^Broker__c(,|$)/, level: 2 });
    await expect(broker).toHaveAttribute('aria-setsize', '1', { timeout: 30_000 });
    await orgBrowserPage.expectCommittedTextFilter('*Object:*Broker*');
  });
});
