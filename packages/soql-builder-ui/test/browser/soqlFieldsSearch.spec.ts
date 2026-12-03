/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { makeField, mountBuilder } from './helpers.js';

test('sorts unselected fields by their displayed API name', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      fields: [
        makeField('Zulu__c', 'Alpha Label'),
        makeField('Alpha__c', 'Zulu Label'),
        makeField('Middle__c', 'Middle Label')
      ]
    },
    query: { sObject: 'Account' }
  });

  const fieldOptions = page.locator('vscode-multi-select vscode-option');
  await expect(fieldOptions).toHaveText(['Alpha__c — Zulu Label', 'Middle__c — Middle Label', 'Zulu__c — Alpha Label']);
});

test('searches and keyboard-selects a field from a large catalog', async ({ page }) => {
  const fields = Array.from({ length: 3000 }, (_, index) =>
    makeField(`GeneratedField${index}__c`, `Generated Field ${String(index).padStart(4, '0')}`)
  );
  fields.push(makeField('TargetField__c', 'Target Field'));

  await mountBuilder(page, { metadata: { fields }, query: { sObject: 'Account' } });
  const fieldsCombobox = page.getByRole('combobox', { name: 'Fields' });

  await test.step('announces a search with no matching fields', async () => {
    await fieldsCombobox.fill('DoesNotExist');
    await expect(page.getByText('No results found.', { exact: true })).toBeVisible();
  });

  await test.step('clears the announcement when the control resets its filter on focus', async () => {
    await fieldsCombobox.blur();
    await fieldsCombobox.focus();
    await expect(page.getByText('No results found.', { exact: true })).toBeHidden();
  });

  await test.step('filters by API name or label', async () => {
    await fieldsCombobox.fill('TargetField__c');
    await expect(page.getByRole('option', { name: 'TargetField__c — Target Field' })).toBeVisible();
  });

  await test.step('selects the filtered field with its checkbox', async () => {
    await page.locator('vscode-multi-select').evaluate(select => {
      const option = select.shadowRoot?.querySelector<HTMLElement>('li.option[data-index="3000"]');
      if (!option) throw new Error('Expected filtered TargetField option');
      option.click();
    });
    await expect
      .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
      .toEqual([{ _tag: 'FieldsSelected', fieldNames: ['TargetField__c'] }]);
  });
});

test('keyboard-selects a field from a large catalog', async ({ page }) => {
  const fields = Array.from({ length: 3000 }, (_, index) =>
    makeField(`GeneratedField${index}__c`, `Generated Field ${String(index).padStart(4, '0')}`)
  );
  fields.push(makeField('TargetField__c', 'Target Field'));

  await mountBuilder(page, { metadata: { fields }, query: { sObject: 'Account' } });
  const fieldsCombobox = page.getByRole('combobox', { name: 'Fields' });

  await test.step('selects the filtered field without a pointer', async () => {
    await fieldsCombobox.fill('TargetField__c');
    await fieldsCombobox.press('ArrowDown');
    await fieldsCombobox.press('Enter');
    await expect
      .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
      .toEqual([{ _tag: 'FieldsSelected', fieldNames: ['TargetField__c'] }]);
  });
});
