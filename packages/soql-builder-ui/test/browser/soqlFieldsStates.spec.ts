/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { emitState, fieldsSelect, makeField, mountBuilder, selectAllFieldsButton } from './helpers.js';

test('renders Fields loading, empty, recoverable-error, restored, and external-update states', async ({ page }) => {
  await test.step('disables Fields until an object is selected', async () => {
    await mountBuilder(page, { metadata: { fields: [] } });
    await expect(fieldsSelect(page)).toHaveAttribute('disabled', '');
    await expect(selectAllFieldsButton(page)).toHaveAttribute('disabled', '');
  });

  await test.step('announces loading while object metadata is pending', async () => {
    await emitState(page, { isFieldsLoading: true, query: { sObject: 'Account' } });
    await expect(fieldsSelect(page)).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('combobox', { name: 'Fields' })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('Loading...', { exact: true })).toBeVisible();
  });

  await test.step('shows the empty state when no ordinary fields are available', async () => {
    await emitState(page, {
      isFieldsLoading: false,
      metadata: { fields: [] },
      query: { sObject: 'Account' }
    });
    await expect(fieldsSelect(page)).not.toHaveAttribute('disabled', '');
    await expect(page.getByText('No results found.', { exact: true })).toBeVisible();
  });

  await test.step('marks a recoverable missing SELECT clause invalid', async () => {
    await emitState(page, {
      metadata: { fields: [makeField('Id', 'Record ID')] },
      query: {
        parseErrors: [
          {
            charInLine: 7,
            lineNumber: 1,
            message: 'Expected at least one selected field',
            type: 'NOSELECT'
          }
        ],
        sObject: 'Account'
      }
    });
    await expect(fieldsSelect(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('combobox', { name: 'Fields' })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Fields*', { exact: true })).toBeVisible();
  });

  await test.step('restores ordinary field selections', async () => {
    await emitState(page, {
      metadata: { fields: [makeField('Id', 'Record ID'), makeField('Name', 'Account Name')] },
      query: { fields: ['Id', 'Name'], parseErrors: [], sObject: 'Account' }
    });
    await expect(fieldsSelect(page)).toHaveJSProperty('value', ['Id', 'Name']);

    await emitState(page, { query: { fields: ['id', 'name'], sObject: 'Account' } });
    await expect(fieldsSelect(page)).toHaveJSProperty('value', ['id', 'name']);
  });

  await test.step('keeps selected fields in query order and sorts the remaining fields by API name', async () => {
    await emitState(page, {
      metadata: {
        fields: [
          makeField('Zulu__c', 'Zulu'),
          makeField('Name', 'Account Name'),
          makeField('Beta__c', 'Beta'),
          makeField('Alpha__c', 'Alpha')
        ]
      },
      query: { fields: ['Zulu__c', 'Name'], sObject: 'Account' }
    });

    await fieldsSelect(page).getByRole('combobox').focus();
    await expect(page.getByRole('option')).toHaveText([
      'Zulu__c — Zulu',
      'Name — Account Name',
      'Alpha__c — Alpha',
      'Beta__c — Beta'
    ]);
    await expect(page.getByRole('option').nth(0).locator('input[type="checkbox"]')).toBeChecked();
    await expect(page.getByRole('option').nth(1).locator('input[type="checkbox"]')).toBeChecked();
  });
});
