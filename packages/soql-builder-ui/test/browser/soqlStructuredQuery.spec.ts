/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect, test } from '@playwright/test';
import { builder, mountBuilder } from './helpers.js';

test('renders a recursive structured root query by default', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      orderBy: [{ field: 'Name', order: 'DESC' }],
      structured: {
        address: [],
        fields: [
          { address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' },
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
              fields: [
                {
                  address: [
                    { clause: 'select' },
                    { selectItem: 1 },
                    { subquery: true },
                    { clause: 'select' },
                    { selectItem: 0 }
                  ],
                  kind: 'field',
                  name: 'LastName'
                }
              ],
              from: 'Contacts',
              orderBy: [{ field: 'LastName', order: 'ASC' }]
            }
          }
        ],
        from: 'Account',
        limit: 10,
        orderBy: [{ field: 'Name', order: 'DESC' }],
        where: true
      }
    }
  });
  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.locator('.structured-query-select')).toHaveCount(2);
  await expect(preview.locator('.structured-query-from').last()).toContainText('Account');
  await expect(preview.locator('.structured-query-order-by').first()).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Toggle Name sort direction; current DESC' })).toHaveText('↓');
  await expect(preview.getByRole('button', { name: 'Toggle Name sort direction; current DESC' })).toHaveAttribute(
    'data-tooltip',
    'Sort Name ascending'
  );
  await expect(preview.getByRole('button', { name: 'Change null ordering for Name; current none' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toHaveAttribute(
    'title',
    'Add a sort field'
  );
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();
  await preview.getByRole('button', { name: 'Change sort field Name' }).click();
  await expect(preview.getByRole('listbox', { name: 'Sort field' })).toBeVisible();
  await preview.getByRole('combobox', { name: 'Sort field' }).press('Escape');
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();
  await expect(preview.getByText('Subquery', { exact: true })).toHaveCount(0);
  await expect(preview.locator('.structured-query-node')).toHaveCount(2);
  const nodesCloseAfterTheirClauses = await preview
    .locator('.structured-query-node')
    .evaluateAll(nodes => nodes.map(node => node.lastElementChild?.classList.contains('structured-query-close')));
  expect(nodesCloseAfterTheirClauses).toEqual([true, true]);

  await preview.getByRole('button', { name: 'Select query' }).first().click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'ScopeFocused', address: [] }]);

  await preview.getByRole('button', { name: 'Select query' }).nth(1).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([
      { _tag: 'ScopeFocused', address: [] },
      { _tag: 'ScopeFocused', address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] }
    ]);

  await preview.getByRole('button', { name: 'Toggle LastName sort direction; current ASC' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'OrderByReplaced',
      previousFieldName: 'LastName',
      orderBy: { field: 'LastName', order: 'DESC' },
      scopeAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      scopeOrderBy: [{ field: 'LastName', order: 'ASC' }]
    });

  await preview.getByRole('button', { name: 'Select field Id' }).click();
  await preview.getByRole('button', { name: 'Select from Account' }).click();
  await preview.getByRole('button', { name: 'Select order by' }).last().click();
  await preview.getByRole('button', { name: 'Select where' }).click();
  await preview.getByRole('button', { name: 'Select limit 10' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ScopeFocused', address: [{ clause: 'limit' }] });
});

test('expands an absent Order By clause into a local draft', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: { address: [], fields: [], orderBy: [] }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByRole('button', { name: 'Add order by' })).toHaveText('+');
  await expect(preview.getByRole('button', { name: 'Add filter' })).toHaveText('+');
  await preview.getByRole('button', { name: 'Add order by' }).first().click();
  await expect(preview.getByRole('combobox', { name: 'Sort field' })).toBeVisible();
});
