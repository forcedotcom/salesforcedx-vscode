/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, fieldsSelect, mountBuilder } from './helpers.js';

test('renders no structured editor until the user selects a scope', async ({ page }) => {
  await mountBuilder(page, {
    query: { sObject: 'Account', scopeNavigation: { scopes: [{ address: [], kind: 'query' }] } }
  });

  await expect(page.getByRole('form', { name: 'Query inputs' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run Query' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get Query Plan' })).toBeVisible();
});

test('renders the focused field-list editor with accessible controls and form association', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      sObject: 'Account',
      scopeNavigation: {
        editableScope: { address: [{ clause: 'select' }], fields: ['Id'], kind: 'fieldList', queryAddress: [] },
        focusedAddress: [{ clause: 'select' }],
        scopes: [
          { address: [], kind: 'query' },
          { address: [{ clause: 'select' }], kind: 'fieldList' }
        ]
      }
    }
  });

  await expect(page.getByRole('form', { name: 'Query inputs' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Fields' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'From' })).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Limit' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Include deleted/archived records' })).toBeVisible();
  await fieldsSelect(page).focus();
  await expect.poll(() => fieldsSelect(page).evaluate(node => node.matches(':focus-within'))).toBe(true);
  await expect(builder(page).getByRole('button', { name: 'Run Query' })).toBeVisible();
});

test('disables subquery insertion when the selected workspace has no child relationships', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Case', name: 'Case', queryable: true }
      ]
    },
    query: {
      sObject: 'Account',
      scopeNavigation: {
        focusedAddress: [],
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: false,
          canRemoveWhere: false,
          hasChildSubqueries: false,
          fields: ['Id'],
          limit: { _tag: 'Empty' },
          queryAddress: [],
          sObject: 'Account',
          where: { conditions: [] }
        },
        scopes: [{ address: [], kind: 'query' }]
      }
    }
  });

  const picker = builder(page).locator('vscode-single-select[name="subquerySObject"]');
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('disabled', '');
  await expect(picker.locator('vscode-option')).toHaveCount(1);
});

test('prioritizes child relationship names when offering a query workspace subquery', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }],
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Case', name: 'Case', queryable: true }
      ]
    },
    query: {
      sObject: 'Account',
      scopeNavigation: {
        focusedAddress: [],
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: false,
          canRemoveWhere: false,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          queryAddress: [],
          sObject: 'Account',
          where: { conditions: [] }
        },
        scopes: [{ address: [], kind: 'query' }]
      }
    }
  });

  const picker = builder(page).locator('vscode-single-select[name="subquerySObject"]');
  await expect(picker.locator('vscode-option').nth(1)).toHaveText('Cases — Case');
});

test('offers parent child relationship names when editing a nested query From clause', async ({ page }) => {
  const nestedAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
  await mountBuilder(page, {
    metadata: {
      byObjectName: {
        account: {
          childRelationships: [
            { childSObject: 'Contact', field: 'AccountId', relationshipName: 'Contacts' },
            { childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }
          ]
        }
      },
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Case', name: 'Case', queryable: true }
      ]
    },
    query: {
      sObject: 'Account',
      scopeNavigation: {
        focusedAddress: nestedAddress,
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: true,
          canRemoveWhere: false,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          parentSObject: 'Account',
          queryAddress: nestedAddress,
          sObject: 'Cases',
          where: { conditions: [] }
        },
        scopes: [{ address: nestedAddress, kind: 'subquery' }]
      }
    }
  });

  const from = builder(page).locator('vscode-single-select[name="sObject"]');
  await expect(from.locator('vscode-option')).toHaveCount(2);
  await expect(from.locator('vscode-option')).toHaveText(['Cases — Case', 'Contacts — Contact']);
});

test('retains relationship choices when a nested FROM clause is focused directly', async ({ page }) => {
  const nestedAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
  await mountBuilder(page, {
    metadata: {
      byObjectName: {
        account: {
          childRelationships: [
            { childSObject: 'Contact', field: 'AccountId', relationshipName: 'Contacts' },
            { childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }
          ]
        }
      },
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Case', name: 'Case', queryable: true }
      ]
    },
    query: {
      sObject: 'Account',
      scopeNavigation: {
        editableScope: {
          address: [...nestedAddress, { clause: 'from' }],
          kind: 'from',
          parentSObject: 'Account',
          queryAddress: nestedAddress,
          sObject: 'Cases'
        },
        focusedAddress: [...nestedAddress, { clause: 'from' }],
        scopes: [{ address: [...nestedAddress, { clause: 'from' }], kind: 'from' }]
      }
    }
  });

  const from = builder(page).locator('vscode-single-select[name="sObject"]');
  await expect(from.locator('vscode-option')).toHaveText(['Cases — Case', 'Contacts — Contact']);
});

test('does not fall back to the root filter in an empty nested query workspace', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
        queryWorkspace: {
          canAddSubquery: false,
          canRemoveSubquery: true,
          canRemoveWhere: false,
          hasChildSubqueries: false,
          fields: ['Subject'],
          limit: { _tag: 'Empty' },
          queryAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
          sObject: 'Cases',
          where: { conditions: [] }
        },
        scopes: [
          { address: [], kind: 'query' },
          { address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }], kind: 'subquery' }
        ]
      },
      where: {
        conditions: [
          {
            condition: {
              compareValue: { type: 'STRING', value: "'Acme'" },
              field: { fieldName: 'Name' },
              operator: '='
            },
            index: 0
          }
        ]
      }
    }
  });

  const where = builder(page).locator('soql-builder-where');
  await expect(where.locator('.where-row')).toHaveCount(0);
  await expect(where.getByRole('button', { name: 'Add' })).toBeVisible();
});
