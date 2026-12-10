/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect, test } from '@playwright/test';
import type { SoqlStructuredQuery } from '../../src/domain.js';
import { builder, makeField, mountBuilder, selectValue } from './helpers.js';

const nestedQuery = (
  from: string,
  address: SoqlStructuredQuery['address'],
  child?: SoqlStructuredQuery
): SoqlStructuredQuery => ({
  address,
  fields: child ? [{ kind: 'subquery', query: child }] : [],
  from,
  orderBy: []
});

test('renders a recursive structured root query by default', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry'), makeField('IsClosed', 'Closed')]
    },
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
        where: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'nested',
            condition: {
              kind: 'andOr',
              andOr: 'OR',
              left: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Technology'" }
              },
              right: {
                kind: 'not',
                condition: {
                  kind: 'fieldCompare',
                  field: { fieldName: 'IsClosed' },
                  operator: '=',
                  compareValue: { type: 'BOOLEAN', value: 'true' }
                }
              }
            }
          }
        }
      }
    }
  });
  const preview = builder(page).getByTestId('query-preview');
  const actionsBeforePreview = await page.locator('soql-builder-app .actions').evaluate(actions => {
    const previewElement = actions.parentElement?.querySelector('[data-testid="query-preview"]');
    if (!(previewElement instanceof Element)) return false;
    return Boolean(actions.compareDocumentPosition(previewElement) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(actionsBeforePreview).toBe(true);
  await expect(preview.locator('.structured-query-select')).toHaveCount(2);
  await expect(preview.locator('.structured-query-from').last()).toContainText('Account');
  await expect(preview.getByRole('button', { name: 'Add or remove fields' }).first()).toHaveText('✎');
  await expect(
    preview
      .locator('.structured-query-select-items')
      .first()
      .locator(':scope > [aria-label="Add or remove fields"]')
      .first()
  ).toBeVisible();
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
  const where = preview.locator('.structured-query-where-group');
  await expect(where).toContainText('Filter');
  await expect(where.getByRole('button', { name: 'Select where' })).toHaveCount(0);
  await expect(where).toHaveCSS('border-top-width', '1px');
  await expect(where.locator('.structured-query-where-leaf')).toHaveCount(3);
  await expect(
    where.locator(
      '.structured-query-where-rows li:not(.structured-query-where-add-row) .structured-query-where-row-number'
    )
  ).toHaveText(['1.', '2.', '3.']);
  await expect(
    where.locator('vscode-textfield[aria-label="Combine numbered filter conditions"]').getByRole('textbox')
  ).toHaveValue('1 AND (2 OR NOT 3)');
  await expect(where.getByRole('button', { name: 'Apply filter composition' })).toHaveAttribute('disabled', '');
  await expect(where.getByRole('button', { name: 'Reset filter composition' })).toHaveAttribute('disabled', '');
  await where.getByRole('button', { name: 'Edit filter condition Name = Acme' }).click();
  await expect(where.getByRole('combobox', { name: 'Field' })).toHaveValue('Name');
  await where.getByRole('combobox', { name: 'Field' }).fill('Industry');
  await where.getByRole('option', { name: 'Industry', exact: true }).click();
  await where.getByRole('button', { name: 'Accept filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'andOr',
        andOr: 'AND',
        left: {
          kind: 'fieldCompare',
          field: { fieldName: 'Industry' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        },
        right: expect.anything()
      }
    });
  await preview.getByRole('button', { name: 'Change sort field Name' }).click();
  await expect(preview.getByRole('listbox', { name: 'Sort field' })).toBeVisible();
  await preview.getByRole('combobox', { name: 'Sort field' }).press('Escape');
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();
  await expect(preview.getByText('Subquery', { exact: true })).toHaveCount(0);
  await expect(preview.locator('.structured-query-node')).toHaveCount(2);
  const selectColorsByDepth = await preview
    .locator('.structured-query-node')
    .evaluateAll(nodes => nodes.map(node => getComputedStyle(node.querySelector('.structured-query-select')!).color));
  expect(selectColorsByDepth[0]).not.toBe(selectColorsByDepth[1]);
  await expect(preview.getByRole('button', { name: 'Remove Subquery' })).toHaveCount(1);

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

  await preview.getByRole('button', { name: 'Remove order by' }).first().click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'OrderByCleared',
      scopeAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    });

  await preview.getByRole('button', { name: 'Remove Subquery' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'SubqueryRemoved',
      scopeAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    });

  await preview.getByRole('button', { name: 'Select field Id' }).click();
  await preview.getByRole('button', { name: 'Select limit 10' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ScopeFocused', address: [{ clause: 'limit' }] });
});

test('collapses and restores populated Order By and Filter clauses without changing the query', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [{ field: 'Name', order: 'DESC' }],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Collapse order by' }).click();
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Expand order by' })).toHaveAttribute(
    'data-tooltip',
    'Expand order by'
  );
  await expect(preview.getByRole('button', { name: 'Expand order by' })).toHaveText('Order By');
  await expect(preview.getByLabel('Collapsed')).toHaveText('…');
  await preview.getByRole('button', { name: 'Expand order by' }).click();
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();

  await preview.getByRole('button', { name: 'Collapse filter' }).click();
  await expect(preview.locator('.structured-query-where-leaf')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Expand filter' })).toHaveAttribute('data-tooltip', 'Expand filter');
  await expect(preview.getByRole('button', { name: 'Expand filter' })).toHaveText('Filter');
  await expect(preview.getByLabel('Collapsed')).toHaveCount(1);
  await preview.getByRole('button', { name: 'Expand filter' }).click();
  await expect(preview.locator('.structured-query-where-leaf')).toHaveCount(1);
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);
});

test('collapses and restores only the fields and subqueries beneath SELECT', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Id', 'Record ID'), makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [
          { address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' },
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
              fields: [],
              from: 'Contacts',
              orderBy: []
            }
          }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview
    .locator('.structured-query-node > .structured-query-select-header')
    .first()
    .getByRole('button', { name: 'Collapse select' })
    .click();
  await expect(preview.getByRole('button', { name: 'Select field Id' })).toHaveCount(0);
  await expect(preview.getByText('Contacts', { exact: true })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Select from Account' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Expand select' })).toHaveAttribute(
    'data-tooltip',
    'Expand SELECT fields and subqueries'
  );
  await preview.getByRole('button', { name: 'Expand select' }).click();
  await expect(preview.getByRole('button', { name: 'Select field Id' })).toBeVisible();
  await expect(preview.getByText('Contacts', { exact: true })).toBeVisible();
});

test('expands an absent Order By clause into a local draft', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: {
      structured: { address: [], fields: [], from: 'Account', orderBy: [] }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toHaveText('…');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await expect(preview.getByRole('button', { name: 'Add order by' })).toHaveText('+');
  await expect(preview.getByRole('button', { name: 'Add filter' })).toHaveText('+');
  await preview.getByRole('button', { name: 'Add order by' }).first().click();
  await expect(preview.getByRole('combobox', { name: 'Sort field' })).toBeVisible();
});

test('opens a local inline predicate draft when adding a filter', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add filter' }).click();
  await expect(preview.getByRole('combobox', { name: 'Field' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Cancel new filter' })).toBeVisible();
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);

  await preview.getByRole('combobox', { name: 'Field' }).fill('Name');
  await preview.getByRole('option', { name: 'Name', exact: true }).click();
  await expect(preview.getByRole('combobox', { name: 'Field' })).toHaveValue('Name');
  await expect(preview.locator('vscode-single-select[aria-label="Operator"]')).toBeVisible();
  const value = preview.locator('vscode-textfield[aria-label="Value"]');
  await expect(value).toBeVisible();
  await value.getByRole('textbox').fill('A');
  await expect(value.getByRole('textbox')).toHaveValue('A');
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);
  await preview.getByRole('button', { name: 'Accept filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'fieldCompare',
        field: { fieldName: 'Name' },
        operator: '=',
        compareValue: { type: 'STRING', value: "'A'" }
      }
    });
});

test('removes a complete inline filter from its trailing action', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Remove entire filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'WhereRemoved', scopeAddress: [] });
});

test('adds and removes inline filter conditions', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Add another condition to this filter' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('Industry');
  await preview.getByRole('option', { name: 'Industry', exact: true }).click();
  await preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox').fill('Technology');
  await preview.getByRole('button', { name: 'Accept filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'andOr',
        andOr: 'AND',
        left: expect.anything(),
        right: {
          kind: 'fieldCompare',
          field: { fieldName: 'Industry' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Technology'" }
        }
      }
    });

  await preview.getByRole('button', { name: 'Remove filter condition Name = Acme' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'WhereRemoved', scopeAddress: [] });
});

test('filters invalid operators after selecting an inline filter field', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('AccountNumber', 'Account Number')] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add filter' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('AccountNumber');
  await preview.getByRole('option', { name: 'AccountNumber', exact: true }).click();
  await expect(preview.getByRole('option', { name: 'includes' })).toHaveCount(0);
  await preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox').fill('100');
  await expect(preview.getByRole('button', { name: 'Accept filter' })).toBeEnabled();
});

test('assists Date predicate values with Salesforce relative date literals', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('CloseDate', 'Close Date'), type: 'date' }] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add filter' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('CloseDate');
  await preview.getByRole('option', { name: 'CloseDate', exact: true }).click();

  const literal = preview.locator('vscode-single-select[aria-label="Relative date literal"]');
  await expect(literal).toBeVisible();
  await expect(literal).toContainText('Current fiscal year — THIS_FISCAL_YEAR');
  await expect(preview.locator('vscode-textfield[aria-label="Value"]')).toHaveAttribute('placeholder', 'YYYY-MM-DD');
  await selectValue(literal, 'THIS_FISCAL_YEAR');
  await expect(preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox')).toHaveValue(
    'THIS_FISCAL_YEAR'
  );
  await expect(preview.getByRole('button', { name: 'Accept filter' })).toBeEnabled();

  await selectValue(literal, 'LAST_N_DAYS:');
  const amount = preview.locator('vscode-textfield[aria-label="Relative date amount"]').getByRole('textbox');
  await expect(amount).toHaveValue('1');
  await amount.fill('30');
  await preview.getByRole('button', { name: 'Accept filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'fieldCompare',
        field: { fieldName: 'CloseDate' },
        operator: '=',
        compareValue: { type: 'DATE', value: 'LAST_N_DAYS:30' }
      }
    });
});

test('keeps the DateTime value pattern visible', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('ClosedDate', 'Closed Date'), type: 'datetime' }] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add filter' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('ClosedDate');
  await preview.getByRole('option', { name: 'ClosedDate', exact: true }).click();
  const value = preview.locator('vscode-textfield[aria-label="Value"]');
  await expect(value).toHaveAttribute('placeholder', 'YYYY-MM-DDThh:mm:ssZ');
  await expect(value).toHaveCSS('min-width', '240px');
});

test('does not show a composition editor for one filter condition', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.locator('vscode-textfield[aria-label="Combine numbered filter conditions"]')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Add another condition to this filter' })).toBeVisible();
  await expect(preview.locator('.structured-query-where-add-row .structured-query-where-row-number')).toHaveText('');
});

test('composes numbered filter conditions without changing their predicate rows', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Technology'" }
          }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview
    .locator('vscode-textfield[aria-label="Combine numbered filter conditions"]')
    .getByRole('textbox')
    .fill('NOT (1 OR 2)');
  await preview.getByRole('button', { name: 'Apply filter composition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'not',
        condition: {
          kind: 'nested',
          condition: {
            kind: 'andOr',
            andOr: 'OR',
            left: expect.anything(),
            right: expect.anything()
          }
        }
      }
    });
});

test('reports invalid numbered filter composition without changing predicate rows', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Technology'" }
          }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview
    .locator('vscode-textfield[aria-label="Combine numbered filter conditions"]')
    .getByRole('textbox')
    .fill('1 AND');
  await expect(preview.getByRole('button', { name: 'Apply filter composition' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('alert')).toContainText('valid expression');
  await expect(preview.getByRole('button', { name: 'Add another condition to this filter' })).toHaveAttribute(
    'disabled',
    ''
  );
  await expect(preview.getByRole('button', { name: 'Edit filter condition Name = Acme' })).toHaveAttribute(
    'disabled',
    ''
  );
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);
});

test('retains the ellipsis for each remaining query-level shadow', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: { address: [], fields: [], from: 'Account', orderBy: [] }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await expect(preview.getByRole('button', { name: 'Add order by' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add filter' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add limit' })).toBeVisible();

  await preview.getByRole('button', { name: 'Add order by' }).click();
  await expect(preview.getByRole('combobox', { name: 'Sort field' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toBeVisible();

  await preview.getByRole('button', { name: 'Cancel new sort field' }).click();
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add limit' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ScopeFocused', address: [{ clause: 'limit' }] });
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toBeVisible();
});

test('edits a query node scalar fields through its trailing inline picker', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Id', 'Record ID'), makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [{ address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' }],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Add or remove fields' }).click();
  await expect(preview.getByRole('listbox', { name: 'Fields' })).toContainText('Name');
  await preview.getByRole('option', { name: 'Name', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'FieldsSelected', fieldNames: ['Id', 'Name'], scopeAddress: [] });
});

test('lists selected inline fields first in query order and uses API names only', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      fields: [
        makeField('Id', 'Record ID'),
        makeField('Name', 'Account Name'),
        makeField('AccountNumber', 'Account Number')
      ]
    },
    query: {
      structured: {
        address: [],
        fields: [
          { address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Name' },
          { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'field', name: 'Id' }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Add or remove fields' }).click();
  await expect(preview.getByRole('listbox', { name: 'Fields' }).getByRole('option')).toHaveText([
    'Name',
    'Id',
    'AccountNumber'
  ]);
});

test('edits a query node From clause inline', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Contact', name: 'Contact', queryable: true }
      ]
    },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Select from Account' }).click();
  await expect(preview.getByRole('listbox', { name: 'From' })).toContainText('Contact');
  await preview.getByRole('option', { name: 'Contact', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ObjectSelected', objectName: 'Contact', scopeAddress: [] });
});

test('confirms an inline From change that discards the query scope', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Contact', name: 'Contact', queryable: true }
      ]
    },
    query: {
      structured: {
        address: [],
        fields: [{ address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' }],
        from: 'Account',
        limit: 10,
        orderBy: [{ field: 'Name' }],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Select from Account' }).click();
  await preview.getByRole('option', { name: 'Contact', exact: true }).click();
  await expect(preview.getByRole('alert')).toContainText('Changing the SObject resets this query');
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);

  await preview.getByRole('button', { name: 'Cancel' }).click();
  await expect(preview.getByRole('button', { name: 'Select from Account' })).toBeVisible();
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);

  await preview.getByRole('button', { name: 'Select from Account' }).click();
  await preview.getByRole('option', { name: 'Contact', exact: true }).click();
  await preview.getByRole('button', { name: 'Change SObject' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ObjectSelected', objectName: 'Contact', scopeAddress: [] });
});

test('offers parent relationship names from a nested query From picker', async ({ page }) => {
  const relationships = [
    { childSObject: 'Contact', field: 'AccountId', relationshipName: 'Contacts' },
    { childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }
  ];
  await mountBuilder(page, {
    metadata: { byObjectName: { account: { childRelationships: relationships } } },
    query: {
      structured: {
        address: [],
        fields: [
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 0 }, { subquery: true }],
              fields: [],
              from: 'Cases',
              orderBy: [],
              parentFrom: 'Account'
            }
          }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Select from Cases' }).click();
  await expect(preview.locator('[data-from-picker]')).toHaveCSS('flex-basis', '448px');
  await expect(preview.getByRole('listbox', { name: 'From' })).toContainText('Cases — Case');
  await expect(preview.getByRole('listbox', { name: 'From' })).toContainText('Contacts — Contact');
});

test('anchors field editing to SELECT rather than an interrupted scalar field run', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      structured: {
        address: [],
        fields: [
          { address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' },
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
              fields: [],
              from: 'Cases',
              orderBy: []
            }
          },
          { address: [{ clause: 'select' }, { selectItem: 2 }], kind: 'field', name: 'Name' }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(
    preview.locator('.structured-query-select-items').first().locator(':scope > [aria-label="Add or remove fields"]')
  ).toHaveCount(1);
});

test('disables inline Order By controls while fields are loading', async ({ page }) => {
  await mountBuilder(page, {
    isFieldsLoading: true,
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [],
        orderBy: [{ field: 'Name', order: 'ASC' }]
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('button', { name: 'Toggle Name sort direction; current ASC' })).toHaveAttribute(
    'disabled',
    ''
  );
  await expect(preview.getByRole('button', { name: 'Change null ordering for Name; current none' })).toHaveAttribute(
    'disabled',
    ''
  );
  await expect(preview.getByRole('button', { name: 'Remove Sort Field Name' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('button', { name: 'Append sort field' })).toHaveAttribute('disabled', '');
});

test('uses the nested query object fields for its inline Order By picker', async ({ page }) => {
  const relationship = { childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' };
  await mountBuilder(page, {
    metadata: {
      byObjectName: {
        account: { childRelationships: [relationship], fields: [makeField('Name', 'Account Name')] },
        case: { childRelationships: [], fields: [makeField('CaseNumber', 'Case Number')] }
      },
      fields: [makeField('Name', 'Account Name')]
    },
    query: {
      structured: {
        address: [],
        fields: [
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 0 }, { subquery: true }],
              fields: [],
              from: 'Cases',
              orderBy: []
            }
          }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).first().click();
  await preview.getByRole('button', { name: 'Add order by' }).first().click();
  await preview.getByRole('combobox', { name: 'Sort field' }).focus();
  await expect(preview.getByRole('listbox', { name: 'Sort field' })).toContainText('CaseNumber');
  await expect(preview.getByRole('listbox', { name: 'Sort field' })).not.toContainText('Name');
});

test('keeps an add-subquery shadow control after existing select items', async ({ page }) => {
  const relationship = { childSObject: 'Contact', field: 'AccountId', relationshipName: 'Contacts' };
  await mountBuilder(page, {
    metadata: {
      byObjectName: { account: { childRelationships: [relationship] } },
      childRelationships: [relationship]
    },
    query: {
      structured: {
        address: [],
        fields: [
          { address: [{ clause: 'select' }, { selectItem: 0 }], kind: 'field', name: 'Id' },
          {
            kind: 'subquery',
            query: {
              address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
              fields: [],
              from: 'Contacts',
              orderBy: []
            }
          }
        ],
        from: 'Account',
        orderBy: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toHaveCount(2);
  await preview.getByRole('button', { name: 'Show query actions' }).last().click();
  await expect(preview.getByRole('button', { name: 'Add subquery' })).toBeVisible();
  await preview.getByRole('button', { name: 'Add subquery' }).click();
  await expect(preview.locator('.structured-query-shadow-clause-active soql-search-select')).toBeVisible();
  await expect(preview.locator('.structured-query-shadow-clause-active')).toHaveCSS('opacity', '1');
  await expect(preview.getByRole('listbox', { name: 'Add Subquery' })).toBeVisible();
  await preview.getByRole('option', { name: 'Contacts — Contact' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'SubqueryAdded', childSObject: 'Contacts', parentSObject: 'Account', scopeAddress: [] });
});

test('renders an add-subquery shadow for every query below the relationship depth limit', async ({ page }) => {
  const depthFourAddress = [
    { clause: 'select' as const },
    { selectItem: 0 },
    { subquery: true as const },
    { clause: 'select' as const },
    { selectItem: 0 },
    { subquery: true as const },
    { clause: 'select' as const },
    { selectItem: 0 },
    { subquery: true as const },
    { clause: 'select' as const },
    { selectItem: 0 },
    { subquery: true as const }
  ];
  const depthFour = nestedQuery('Flags', depthFourAddress);
  const depthThree = nestedQuery('Votes', depthFourAddress.slice(0, -3), depthFour);
  const depthTwo = nestedQuery('Comments', depthFourAddress.slice(0, -6), depthThree);
  const depthOne = nestedQuery('Cases', depthFourAddress.slice(0, -9), depthTwo);
  const root = nestedQuery('Account', [], depthOne);
  await mountBuilder(page, {
    metadata: {
      byObjectName: {
        account: { childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }] },
        case: {
          childRelationships: [{ childSObject: 'CaseComment', field: 'ParentId', relationshipName: 'Comments' }]
        },
        casecomment: {
          childRelationships: [{ childSObject: 'CaseCommentVote', field: 'CommentId', relationshipName: 'Votes' }]
        },
        casecommentvote: {
          childRelationships: [{ childSObject: 'CaseCommentFlag', field: 'VoteId', relationshipName: 'Flags' }]
        },
        casecommentflag: {
          childRelationships: [{ childSObject: 'Child', field: 'ParentId', relationshipName: 'Children' }]
        }
      }
    },
    query: { structured: root }
  });

  await expect(
    builder(page).getByTestId('query-preview').getByRole('button', { name: 'Show query actions' })
  ).toHaveCount(5);
});
