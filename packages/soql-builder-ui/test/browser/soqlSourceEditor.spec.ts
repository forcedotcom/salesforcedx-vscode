/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { emitState, mountBuilder } from './helpers.js';

test('edits the complete query through the CodeMirror source editor', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      originalSoqlStatement: 'SELECT Id FROM Account',
      scopeNavigation: { scopes: [] }
    }
  });

  const editor = page.locator('soql-source-editor .cm-content');
  await expect(editor).toHaveText('SELECT Id FROM Account');
  await expect(editor).toBeFocused();
  await editor.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.type('SELECT Id, Name FROM Account');

  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'FullQueryTextApplied', text: 'SELECT Id, Name FROM Account' });
});

test('accepts authoritative source updates without republishing them', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      originalSoqlStatement: 'SELECT Id FROM Account',
      scopeNavigation: { scopes: [] }
    }
  });

  const editor = page.locator('soql-source-editor .cm-content');
  await emitState(page, { query: { originalSoqlStatement: 'SELECT Name FROM Contact' } });

  await expect(editor).toHaveText('SELECT Name FROM Contact');
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).not.toContainEqual(
    expect.objectContaining({ _tag: 'FullQueryTextApplied' })
  );
});
