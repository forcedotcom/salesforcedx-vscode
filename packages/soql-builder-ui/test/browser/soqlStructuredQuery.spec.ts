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
  await expect(preview.getByRole('button', { name: 'Add or remove fields' }).first().locator('svg')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add or remove fields' }).first()).toHaveCSS('height', '36px');
  await expect(
    preview
      .locator('.structured-query-select-items')
      .first()
      .locator(':scope > [aria-label="Edit SELECT field Id"]')
      .first()
  ).toBeVisible();
  await expect(preview.locator('.structured-query-order-by').first()).toBeVisible();
  const whereBeforeOrderBy = await preview.evaluate(previewElement => {
    const rootQuery = previewElement.querySelector(':scope > .structured-query > .structured-query-node');
    const whereGroup = rootQuery?.querySelector(':scope > .structured-query-where-group');
    const orderBy = rootQuery?.querySelector(':scope > .structured-query-order-by-group');
    return (
      whereGroup instanceof Element &&
      orderBy instanceof Element &&
      Boolean(whereGroup.compareDocumentPosition(orderBy) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
  });
  expect(whereBeforeOrderBy).toBe(true);
  await expect(preview.getByRole('button', { name: 'Toggle Name sort direction; current DESC' })).toHaveText('DESC');
  await expect(preview.getByRole('button', { name: 'Toggle Name sort direction; current DESC' })).toHaveAttribute(
    'data-tooltip',
    'Sort Name ascending'
  );
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toHaveCSS('color', 'rgb(55, 148, 255)');
  await expect(preview.getByRole('button', { name: 'Collapse order by' }).last()).toHaveCSS(
    'color',
    'rgb(55, 148, 255)'
  );
  await expect(preview.getByRole('button', { name: 'Change null ordering for Name; current none' })).toHaveText(
    'NULLS'
  );
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toHaveAttribute(
    'title',
    'Add a sort field'
  );
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first().locator('svg')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toHaveCSS('height', '36px');
  await expect(preview.getByRole('button', { name: 'Append sort field' }).first()).toHaveCSS('width', '36px');
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();
  const where = preview.locator('.structured-query-where-group');
  await expect(where).toContainText('WHERE');
  await expect(where.getByRole('button', { name: 'Select where' })).toHaveCount(0);
  await expect(where).toHaveCSS('border-top-width', '0px');
  await expect(where.locator(':scope > .structured-query-clause-label')).toHaveCount(1);
  await expect(where.locator(':scope > .structured-query-clause-content')).toHaveCount(1);
  await expect(where.locator(':scope > .structured-query-clause-actions')).toHaveCount(1);
  await expect(where).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-order-by-group').last()).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-select-header').first()).toHaveCSS('align-items', 'center');
  await expect(where).toHaveCSS('min-height', '36px');
  await expect(preview.locator('.structured-query-order-by-group').last()).toHaveCSS('min-height', '36px');
  await expect(preview.locator('.structured-query-select-header').first()).toHaveCSS('min-height', '36px');
  await expect(preview.locator('.structured-query-select-header > .structured-query-clause-label')).toHaveCount(2);
  await expect(preview.locator('.structured-query-select-header > .structured-query-clause-content')).toHaveCount(2);
  await expect(preview.locator('.structured-query-from').last().locator('..')).toHaveClass(
    /structured-query-clause-row/
  );
  await expect(
    preview.locator('.structured-query-from').last().locator('..').locator(':scope > .structured-query-clause-label')
  ).toHaveCount(1);
  await expect(
    preview.locator('.structured-query-from').last().locator('..').locator(':scope > .structured-query-clause-content')
  ).toHaveCount(1);
  await expect(preview.locator('.structured-query-from').last().locator('..')).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-from').last().locator('..')).toHaveCSS('min-height', '36px');
  await expect(preview.getByRole('button', { name: 'Edit limit 10' }).locator('..')).toHaveCSS('align-items', 'center');
  await expect(preview.getByRole('button', { name: 'Edit limit 10' }).locator('..')).toHaveCSS('min-height', '36px');
  await expect(where.locator('.structured-query-where-leaf')).toHaveCount(3);
  await expect(where.getByRole('button', { name: 'Edit WHERE field Name' })).toHaveText('Name');
  await expect(where.getByRole('button', { name: 'Edit WHERE operator =' })).toHaveCount(3);
  await expect(where.getByRole('button', { name: 'Edit WHERE value Acme' })).toHaveText("'Acme'");
  await expect(where.locator('.structured-query-where-source')).toContainText('AND');
  await expect(where.getByRole('button', { name: 'Edit WHERE field Industry' })).toHaveText('Industry');
  await expect(where.getByRole('button', { name: 'Edit WHERE value Technology' })).toHaveText("'Technology'");
  await expect(where.locator('.structured-query-where-source')).toContainText('OR');
  await expect(where.locator('.structured-query-where-source')).toContainText('NOT');
  await expect(where.getByRole('button', { name: 'Edit WHERE field IsClosed' })).toHaveText('IsClosed');
  await expect(where.getByRole('button', { name: 'Edit WHERE value true' })).toHaveText('true');
  await expect(where.locator('.structured-query-where-source .structured-query-parenthesis')).toHaveText(['(', ')']);
  await expect(where.getByRole('button', { name: 'Edit WHERE expression' }).locator('svg')).toBeVisible();
  await expect(where.locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]')).toHaveCount(0);
  await where.getByRole('button', { name: 'Edit WHERE field Name' }).click();
  await expect(where.getByRole('combobox', { name: 'Field' })).toHaveValue('Name');
  await where.getByRole('combobox', { name: 'Field' }).fill('Industry');
  await where.getByRole('option', { name: 'Industry', exact: true }).click();
  await where.getByRole('button', { name: 'Accept WHERE condition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      scopeAddress: [],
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
  const rootWhereColor = await where.locator('.structured-query-where').evaluate(node => getComputedStyle(node).color);
  expect(rootWhereColor).toBe(selectColorsByDepth[0]);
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

  await preview.getByRole('button', { name: 'Edit SELECT field Id' }).click();
  await expect(preview.getByRole('listbox', { name: 'Fields' })).toBeVisible();
  await preview.getByRole('combobox', { name: 'Fields' }).press('Escape');
  await preview.getByRole('button', { name: 'Edit limit 10' }).click();
  await expect(preview.locator('vscode-textfield[aria-label="Limit"]')).toBeVisible();
  await preview.locator('vscode-textfield[aria-label="Limit"]').getByRole('spinbutton').fill('20');
  await preview.locator('vscode-textfield[aria-label="Limit"]').getByRole('spinbutton').press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'LimitChanged', limit: { _tag: 'Valid', value: 20 }, scopeAddress: [] });
});

test('starts an empty root query with a model-backed FROM picker', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Contact', name: 'Contact', queryable: true }
      ]
    },
    query: { originalSoqlStatement: '' }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByText('From', { exact: true })).toBeVisible();
  await expect(preview.getByRole('combobox', { name: 'From' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add or remove fields' })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toHaveCount(0);

  await preview.getByRole('combobox', { name: 'From' }).fill('Account');
  await preview.getByRole('option', { name: 'Account', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ObjectSelected', objectName: 'Account', scopeAddress: [] });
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
  await expect(preview.getByRole('button', { name: 'Expand order by' })).toHaveCSS('color', 'rgb(55, 148, 255)');
  await expect(preview.locator('.structured-query-collapsed-summary')).toHaveText('1 sort field');
  await expect(preview.locator('.structured-query-collapsed-clause')).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-collapsed-clause')).toHaveCSS('min-height', '36px');
  await expect(preview.getByLabel('Collapsed')).toHaveText('…');
  await expect(preview.locator('.structured-query-collapsed-summary')).toHaveCSS('color', 'rgb(55, 148, 255)');
  await expect(preview.locator('.structured-query-collapsed-clause')).not.toContainText('>');
  await preview.getByRole('button', { name: 'Expand order by' }).click();
  await expect(preview.getByRole('button', { name: 'Change sort field Name' })).toBeVisible();

  await preview.getByRole('button', { name: 'Collapse WHERE' }).click();
  await expect(preview.locator('.structured-query-where-leaf')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Expand WHERE' })).toHaveAttribute('data-tooltip', 'Expand WHERE');
  await expect(preview.getByRole('button', { name: 'Expand WHERE' })).toHaveText('WHERE');
  await expect(preview.getByRole('button', { name: 'Expand WHERE' })).toHaveCSS('color', 'rgb(55, 148, 255)');
  await expect(preview.locator('.structured-query-collapsed-summary')).toHaveText('1 condition');
  await expect(preview.locator('.structured-query-collapsed-clause')).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-collapsed-clause')).toHaveCSS('min-height', '36px');
  await expect(preview.locator('.structured-query-collapsed-summary')).toHaveCSS('color', 'rgb(55, 148, 255)');
  await expect(preview.getByLabel('Collapsed')).toHaveCount(1);
  await preview.getByRole('button', { name: 'Expand WHERE' }).click();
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
  await preview.getByRole('button', { name: 'Collapse select' }).first().click();
  await expect(preview.locator('.structured-query-select-header').first()).toHaveCSS('align-items', 'center');
  await expect(preview.locator('.structured-query-select-header').first()).toHaveCSS('min-height', '36px');
  await expect(preview.getByRole('button', { name: 'Edit SELECT field Id' })).toHaveCount(0);
  await expect(preview.locator('.structured-query-select-header .structured-query-collapsed-summary')).toHaveText(
    'Account · 1 field · 1 subquery'
  );
  await expect(preview.getByRole('button', { name: 'Select from Account' })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Expand select' })).toHaveAttribute(
    'data-tooltip',
    'Expand SELECT fields and subqueries'
  );
  await preview.getByRole('button', { name: 'Expand select' }).click();
  await expect(preview.getByRole('button', { name: 'Edit SELECT field Id' })).toBeVisible();
  await expect(preview.getByText('Contacts', { exact: true })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Select from Account' })).toBeVisible();
});

test('expands an absent Order By clause into a local draft', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: {
      structured: { address: [], fields: [], from: 'Account', orderBy: [] }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview.getByRole('button', { name: 'Show query actions' }).locator('svg')).toBeVisible();
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await expect(preview.getByRole('button', { name: 'Add order by' }).locator('svg')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add WHERE' }).locator('svg')).toBeVisible();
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
  await preview.getByRole('button', { name: 'Add WHERE' }).click();
  await expect(preview.getByRole('combobox', { name: 'Field' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Cancel new WHERE condition' })).toBeVisible();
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
  await preview.getByRole('button', { name: 'Accept WHERE condition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      scopeAddress: [],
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
  await preview.getByRole('button', { name: 'Remove entire WHERE clause' }).click();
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
  await preview.getByRole('button', { name: 'Add another WHERE condition' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('Industry');
  await preview.getByRole('option', { name: 'Industry', exact: true }).click();
  await preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox').fill('Technology');
  await preview.getByRole('button', { name: 'Accept WHERE condition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      scopeAddress: [],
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

  await preview.getByRole('button', { name: 'Remove WHERE condition Name = Acme' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'WhereRemoved', scopeAddress: [] });
});

test('groups mixed WHERE precedence when appending a condition', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'andOr',
          andOr: 'OR',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Global'" }
          }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Add another WHERE condition' }).click();
  await expect(preview.getByRole('button', { name: 'Edit WHERE expression' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('button', { name: 'Remove WHERE condition Name = Acme' })).toHaveAttribute(
    'disabled',
    ''
  );
  await preview.getByRole('combobox', { name: 'Field' }).fill('Industry');
  await preview.getByRole('option', { name: 'Industry', exact: true }).click();
  await preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox').fill('Technology');
  await preview.getByRole('button', { name: 'Accept WHERE condition' }).click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).findLast(action => action._tag === 'WhereRootChanged')
      )
    )
    .toMatchObject({
      root: {
        kind: 'andOr',
        andOr: 'AND',
        left: { kind: 'nested', condition: { kind: 'andOr', andOr: 'OR' } }
      }
    });
});

test('edits a selected WHERE operator or value token without opening the other controls', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [],
        where: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: 'LIKE',
          compareValue: { type: 'STRING', value: "'Acme%'" }
        }
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Edit WHERE operator LIKE' }).click();
  await expect(preview.locator('vscode-single-select[aria-label="Operator"]')).toBeVisible();
  const editorTextNodes = await preview.locator('.structured-query-where-leaf-editor').evaluate(editor =>
    [...editor.childNodes]
      .filter((node): node is Text => node.nodeType === Node.TEXT_NODE)
      .map(node => node.textContent?.trim())
      .filter(Boolean)
  );
  expect(editorTextNodes).not.toContain('>');
  await expect(preview.locator('.structured-query-where-leaf-editor')).toHaveCSS('display', 'grid');
  await expect(preview.getByRole('button', { name: 'Edit WHERE field Name' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Edit WHERE value Acme' })).toBeVisible();
  await preview.getByRole('button', { name: 'Cancel WHERE edit' }).click();

  await preview.getByRole('button', { name: 'Edit WHERE value Acme' }).click();
  await expect(preview.locator('vscode-textfield[aria-label="Value"]')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Edit WHERE operator LIKE' })).toBeVisible();
});

test('filters invalid operators after selecting an inline filter field', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('AccountNumber', 'Account Number')] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add WHERE' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('AccountNumber');
  await preview.getByRole('option', { name: 'AccountNumber', exact: true }).click();
  await expect(preview.getByRole('option', { name: 'includes' })).toHaveCount(0);
  await preview.locator('vscode-textfield[aria-label="Value"]').getByRole('textbox').fill('100');
  await expect(preview.getByRole('button', { name: 'Accept WHERE condition' })).toBeEnabled();
});

test('assists Date predicate values with Salesforce relative date literals', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('CloseDate', 'Close Date'), type: 'date' }] },
    query: { structured: { address: [], fields: [], from: 'Account', orderBy: [] } }
  });

  const preview = builder(page).getByTestId('query-preview');
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add WHERE' }).click();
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
  await expect(preview.getByRole('button', { name: 'Accept WHERE condition' })).toBeEnabled();

  await selectValue(literal, 'LAST_N_DAYS:');
  const amount = preview.locator('vscode-textfield[aria-label="Relative date amount"]').getByRole('textbox');
  await expect(amount).toHaveValue('1');
  await amount.fill('30');
  await preview.getByRole('button', { name: 'Accept WHERE condition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      scopeAddress: [],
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
  await preview.getByRole('button', { name: 'Add WHERE' }).click();
  await preview.getByRole('combobox', { name: 'Field' }).fill('ClosedDate');
  await preview.getByRole('option', { name: 'ClosedDate', exact: true }).click();
  const value = preview.locator('vscode-textfield[aria-label="Value"]');
  await expect(value).toHaveAttribute('placeholder', 'YYYY-MM-DDThh:mm:ssZ');
  await expect(value).toHaveCSS('min-width', '240px');
});

test('keeps the composition editor hidden until explicitly requested', async ({ page }) => {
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
  await expect(preview.locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Add another WHERE condition' })).toBeVisible();
  await preview.getByRole('button', { name: 'Edit WHERE expression' }).click();
  await expect(
    preview.locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]').getByRole('textbox')
  ).toHaveValue('1');
  await preview.getByRole('button', { name: 'Cancel WHERE composition' }).click();
  await expect(preview.locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);
});

test('composes numbered WHERE conditions without changing the source-like predicate expression', async ({ page }) => {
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
  await expect(preview.getByRole('button', { name: 'Edit WHERE field Name' })).toHaveText('Name');
  await expect(preview.getByRole('button', { name: 'Edit WHERE value Acme' })).toHaveText("'Acme'");
  await expect(preview.locator('.structured-query-where-source')).toContainText('AND');
  await expect(preview.getByRole('button', { name: 'Edit WHERE field Industry' })).toHaveText('Industry');
  await expect(preview.getByRole('button', { name: 'Edit WHERE value Technology' })).toHaveText("'Technology'");
  await preview.getByRole('button', { name: 'Edit WHERE expression' }).click();
  await preview
    .locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]')
    .getByRole('textbox')
    .fill('NOT (1 OR 2)');
  await preview.getByRole('button', { name: 'Apply WHERE composition' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'WhereRootChanged',
      scopeAddress: [],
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

test('reports invalid numbered WHERE composition without changing the source-like predicate expression', async ({
  page
}) => {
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
  await preview.getByRole('button', { name: 'Edit WHERE expression' }).click();
  await preview
    .locator('vscode-textfield[aria-label="Compose numbered WHERE conditions"]')
    .getByRole('textbox')
    .fill('1 AND');
  await expect(preview.getByRole('button', { name: 'Apply WHERE composition' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('alert')).toContainText('valid expression');
  await expect(preview.getByRole('button', { name: 'Add another WHERE condition' })).toHaveAttribute('disabled', '');
  await expect(preview.getByRole('button', { name: 'Edit WHERE field Name' })).toHaveAttribute('disabled', '');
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
  await expect(preview.getByRole('button', { name: 'Add WHERE' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Add limit' })).toBeVisible();

  await preview.getByRole('button', { name: 'Add order by' }).click();
  await expect(preview.getByRole('combobox', { name: 'Sort field' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Show query actions' })).toBeVisible();

  await preview.getByRole('button', { name: 'Cancel new sort field' }).click();
  await preview.getByRole('button', { name: 'Show query actions' }).click();
  await preview.getByRole('button', { name: 'Add limit' }).click();
  await expect(preview.locator('vscode-textfield[aria-label="Limit"]')).toBeVisible();
  expect(await page.evaluate(() => window.soqlBuilderHarness.recordedActions())).toEqual([]);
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
  await expect(preview.locator('.structured-query-select-header > .structured-query-select-foreground')).toHaveCount(1);
  await expect(preview.locator('.structured-query-select-items .structured-query-select-foreground')).toHaveCount(0);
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

test('places field editing at the next SELECT insertion point', async ({ page }) => {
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
    preview
      .locator('.structured-query-select-header')
      .first()
      .locator('.structured-query-select-items > .structured-query-select-actions')
  ).toHaveCount(1);
  await expect(
    preview.locator('.structured-query-select-header').first().getByRole('button', { name: 'Add or remove fields' })
  ).toHaveCount(1);
});

test('places sort and WHERE append controls at their next insertion points', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Id', 'Record ID'), makeField('Name', 'Account Name')] },
    query: {
      structured: {
        address: [],
        fields: [],
        from: 'Account',
        orderBy: [{ field: 'Id', order: 'ASC' }],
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
  await expect(
    preview.locator('.structured-query-order-by-expressions > .structured-query-order-append-action')
  ).toHaveCount(1);
  await expect(preview.locator('.structured-query-clause-actions > [aria-label="Append sort field"]')).toHaveCount(0);
  await expect(preview.locator('.structured-query-where-source > .structured-query-where-append-action')).toHaveCount(
    1
  );
  await expect(
    preview.locator('.structured-query-clause-actions > [aria-label="Add another WHERE condition"]')
  ).toHaveCount(0);

  await preview.getByRole('button', { name: 'Change sort field Id' }).click();
  await expect(preview.locator('.structured-query-order-by-group > .structured-query-order-foreground')).toHaveCount(1);
  await expect(preview.locator('.structured-query-order-controls .structured-query-order-foreground')).toHaveCount(0);
  await preview.getByRole('combobox', { name: 'Sort field' }).press('Escape');

  await preview.getByRole('button', { name: 'Edit WHERE field Name' }).click();
  await expect(preview.locator('.structured-query-where-group > .structured-query-where-foreground')).toHaveCount(1);
  await expect(preview.locator('.structured-query-where-leaf .structured-query-where-foreground')).toHaveCount(0);
  await preview.getByRole('combobox', { name: 'Field', exact: true }).press('Escape');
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
