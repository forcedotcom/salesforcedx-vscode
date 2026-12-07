/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { fieldsSelect, fromSelect, mountBuilder } from './helpers.js';

test('blocks unsupported queries with ordered guidance and permits editing anyway', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      parseErrors: [{ charInLine: 7, lineNumber: 1, message: 'Unexpected token', type: 'UNKNOWN' }],
      unsupportedSyntax: [
        {
          reason: { message: 'OFFSET is not supported.', reasonCode: 'unmodeled:offset' },
          unmodeledSyntax: 'OFFSET 5'
        }
      ]
    }
  });

  const alert = page.getByRole('alert');
  await expect(alert).toContainText("Your query contains syntax errors that SOQL Builder can't parse.");
  await expect(alert).toContainText('Unexpected token');
  await expect(alert).toContainText('OFFSET is not supported.');
  await expect(fromSelect(page)).toHaveCount(0);
  await expect(fieldsSelect(page)).toHaveCount(0);
  await expect(page.locator('soql-source-editor .cm-content')).toHaveText('');

  await page.getByRole('button', { name: 'Edit Query Anyway' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'NotificationsDismissed' }]);
});

test('blocks the builder for a missing default org and requests the existing default-org action', async ({ page }) => {
  await mountBuilder(page, { hasNoDefaultOrg: true });

  await expect(page.getByRole('alert')).toHaveText('No default org');
  await expect(page.getByRole('button', { name: 'Set a Default Org' })).toBeVisible();
  await expect(page.locator('soql-source-editor .cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Set a Default Org' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'SetDefaultOrgRequested' }]);
});
