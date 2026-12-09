/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect, test } from '@playwright/test';
import type { SoqlStructuredQuery } from '../../src/domain.js';
import { builder, makeField, mountBuilder } from './helpers.js';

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
  await expect(preview.getByRole('button', { name: 'Remove Subquery' })).toHaveCount(1);
  const nodesCloseAfterTheirClauses = await preview
    .locator('.structured-query-node')
    .evaluateAll(nodes => nodes.map(node => node.lastElementChild?.querySelector('.structured-query-close') !== null));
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
