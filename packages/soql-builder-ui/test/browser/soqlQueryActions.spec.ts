/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { emitState, mountBuilder, queryPlanButton, runQueryButton } from './helpers.js';

test('dispatches query actions once and reflects their independent progress states', async ({ page }) => {
  await mountBuilder(page, { query: { fields: ['Id'], sObject: 'Account' } });

  await expect(runQueryButton(page)).toBeEnabled();
  await expect(queryPlanButton(page)).toBeEnabled();

  await runQueryButton(page).click();
  await queryPlanButton(page).click();

  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'RunQueryRequested' }, { _tag: 'QueryPlanRequested' }]);

  await emitState(page, { isQueryRunning: true, isQueryPlanRunning: true });
  await expect(runQueryButton(page)).toHaveAttribute('disabled', '');
  await expect(queryPlanButton(page)).toHaveAttribute('disabled', '');
  await expect(page.getByText('Running...', { exact: true })).toBeVisible();
  await expect(page.getByText('Getting Plan...', { exact: true })).toBeVisible();

  await emitState(page, { isQueryRunning: false });
  await expect(runQueryButton(page)).toBeEnabled();
  await expect(queryPlanButton(page)).toHaveAttribute('disabled', '');
});

test('uses the selected Tooling API mode for query actions', async ({ page }) => {
  await mountBuilder(page, { query: { fields: ['Id'], sObject: 'Account' } });

  const toolingApi = page.locator('vscode-checkbox[name="toolingApi"]');
  await toolingApi.evaluate((node: HTMLElement & { checked: boolean }) => {
    node.checked = true;
    node.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  });
  await runQueryButton(page).click();
  await queryPlanButton(page).click();

  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([
      { _tag: 'ToolingApiChanged', useToolingApi: true },
      { _tag: 'RunQueryRequested' },
      { _tag: 'QueryPlanRequested' }
    ]);
});

test('disables query actions until the query is runnable', async ({ page }) => {
  await mountBuilder(page);

  await expect(runQueryButton(page)).toHaveAttribute('disabled', '');
  await expect(queryPlanButton(page)).toHaveAttribute('disabled', '');

  await emitState(page, { query: { fields: ['Id'], sObject: 'Account' } });
  await expect(runQueryButton(page)).toBeEnabled();
  await expect(queryPlanButton(page)).toBeEnabled();

  await emitState(page, { hasNoDefaultOrg: true });
  await expect(runQueryButton(page)).toHaveAttribute('disabled', '');
  await expect(queryPlanButton(page)).toHaveAttribute('disabled', '');
});
