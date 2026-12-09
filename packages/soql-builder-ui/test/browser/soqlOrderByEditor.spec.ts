/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, emitState, makeField, mountBuilder, selectValue } from './helpers.js';

const orderByEditor = (page: Parameters<typeof builder>[0]) => builder(page).locator('soql-builder-order-by');

test('adds, updates, restores, and removes ordered sort fields', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      fields: [
        makeField('Name', 'Account Name'),
        makeField('Industry', 'Industry'),
        { ...makeField('Unsortable__c', 'Unsortable'), sortable: false }
      ]
    },
    query: { orderBy: [{ field: 'Industry', order: 'DESC', nulls: 'NULLS LAST' }] }
  });

  const editor = orderByEditor(page);
  const field = editor.getByRole('combobox', { name: 'Order By' });
  await expect(field).toHaveValue('Industry');
  await expect(editor.locator('vscode-single-select[name="orderByDirection"]')).toHaveJSProperty('value', 'DESC');
  await expect(editor.locator('vscode-single-select[name="orderByNulls"]')).toHaveJSProperty('value', 'NULLS LAST');
  await field.fill('Unsortable');
  await expect(editor.getByRole('option')).toHaveCount(0);

  await field.fill('Account');
  await field.press('ArrowDown');
  await field.press('Enter');
  await selectValue(editor.locator('vscode-single-select[name="orderByDirection"]'), 'ASC');
  await selectValue(editor.locator('vscode-single-select[name="orderByNulls"]'), 'NULLS FIRST');
  await editor.getByRole('button', { name: 'Save Sort Field' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'OrderByUpserted', orderBy: { field: 'Name', order: 'ASC', nulls: 'NULLS FIRST' } });

  await field.fill('Industry');
  await field.press('ArrowDown');
  await field.press('Enter');
  await selectValue(editor.locator('vscode-single-select[name="orderByDirection"]'), 'ASC');
  await editor.getByRole('button', { name: 'Save Sort Field' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'OrderByUpserted', orderBy: { field: 'Industry', order: 'ASC', nulls: 'NULLS LAST' } });

  await emitState(page, {
    query: {
      orderBy: [
        { field: 'Industry', order: 'DESC', nulls: 'NULLS LAST' },
        { field: 'Name', order: 'ASC', nulls: 'NULLS FIRST' }
      ]
    }
  });
  await expect(editor.locator('.order-by-list')).toHaveAccessibleName('Saved sort fields');
  await expect(editor.locator('.order-by-list li')).toHaveCount(2);
  await editor.getByRole('button', { name: 'Move Up Name' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'OrderByMoved', fieldName: 'Name', direction: 'up' });

  await editor.getByRole('button', { name: 'Remove Sort Field' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'OrderByRemoved', fieldName: 'Industry' });

  await emitState(page, { query: { orderBy: [{ field: 'Name', order: 'ASC', nulls: 'NULLS FIRST' }] } });
  await expect(field).toHaveValue('Name — Account Name');
  await expect(editor.getByRole('button', { name: 'Remove Sort Field' })).toBeVisible();
  await editor.getByRole('button', { name: 'Remove Sort Field' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'OrderByRemoved', fieldName: 'Name' });

  await emitState(page, { query: { orderBy: [] } });
  await expect(field).toHaveValue('');
  await expect(editor.getByRole('button', { name: 'Remove Sort Field' })).toHaveCount(0);
});

test('shows its loading state and disables all sort controls', async ({ page }) => {
  await mountBuilder(page, { metadata: { fields: [makeField('Name', 'Account Name')] } });

  await emitState(page, { isFieldsLoading: true });

  const editor = orderByEditor(page);
  await expect(editor.getByText('Loading... Order By')).toBeVisible();
  await expect(editor.getByRole('combobox', { name: 'Order By' })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Save Sort Field' })).toHaveAttribute('disabled', '');
});
