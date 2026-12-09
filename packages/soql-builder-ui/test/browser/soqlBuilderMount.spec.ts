/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, emitState, fieldsSelect, mountBuilder } from './helpers.js';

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
  await page.getByRole('combobox', { name: 'Fields' }).focus();
  await expect.poll(() => fieldsSelect(page).evaluate(node => node.matches(':focus-within'))).toBe(true);
  await expect(builder(page).getByRole('button', { name: 'Run Query' })).toBeVisible();
});

test('does not render the legacy Order By editor for a focused query workspace', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: [],
        queryWorkspace: {
          canAddSubquery: false,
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

  await expect(builder(page).locator('soql-builder-order-by')).toHaveCount(0);
});

test('retains nested query subquery capabilities for a directly selected field list', async ({ page }) => {
  const queryAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true as const }];
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        editableScope: {
          address: [...queryAddress, { clause: 'select' }],
          fields: ['Id'],
          kind: 'fieldList',
          queryAddress
        },
        focusedAddress: [...queryAddress, { clause: 'select' }],
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: true,
          canRemoveWhere: true,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          queryAddress,
          sObject: 'Cases',
          where: { conditions: [] }
        },
        scopes: [{ address: [...queryAddress, { clause: 'select' }], kind: 'fieldList' }]
      }
    },
    metadata: {
      childRelationships: [{ childSObject: 'CaseComment', field: 'ParentId', relationshipName: 'CaseComments' }]
    }
  });

  await expect(page.getByRole('combobox', { name: 'Add Subquery' })).not.toHaveAttribute('disabled', '');
  await expect(page.getByRole('button', { name: 'Remove Subquery' })).toBeVisible();
});

test('retains selected-field counts while switching root and nested query scopes', async ({ page }) => {
  const nestedAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true as const }];
  const rootWorkspace = {
    canAddSubquery: false,
    canRemoveSubquery: false,
    canRemoveWhere: false,
    fields: ['Id', 'Name'],
    hasChildSubqueries: false,
    limit: { _tag: 'Empty' as const },
    queryAddress: [],
    sObject: 'Account',
    where: { conditions: [] }
  };
  const nestedWorkspace = {
    ...rootWorkspace,
    canRemoveSubquery: true,
    fields: ['Subject'],
    queryAddress: nestedAddress,
    sObject: 'Cases'
  };
  await mountBuilder(page, {
    query: {
      fields: ['Id', 'Name'],
      scopeNavigation: { focusedAddress: [], queryWorkspace: rootWorkspace, scopes: [{ address: [], kind: 'query' }] }
    }
  });
  await expect(fieldsSelect(page)).toHaveJSProperty('value', ['Id', 'Name']);

  await emitState(page, {
    query: {
      fields: ['Id', 'Name'],
      scopeNavigation: {
        focusedAddress: nestedAddress,
        queryWorkspace: nestedWorkspace,
        scopes: [{ address: nestedAddress, kind: 'query' }]
      }
    }
  });
  await expect(fieldsSelect(page)).toHaveJSProperty('value', ['Subject']);

  await emitState(page, {
    query: {
      fields: ['Id', 'Name'],
      scopeNavigation: { focusedAddress: [], queryWorkspace: rootWorkspace, scopes: [{ address: [], kind: 'query' }] }
    }
  });
  await expect(fieldsSelect(page)).toHaveJSProperty('value', ['Id', 'Name']);
});

test('renders only the Filter editor for a selected WHERE condition', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        editableScope: {
          address: [{ clause: 'where' }],
          kind: 'condition',
          queryAddress: []
        },
        focusedAddress: [{ clause: 'where' }],
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: false,
          canRemoveWhere: true,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          queryAddress: [],
          sObject: 'Account',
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
        },
        scopes: [{ address: [{ clause: 'where' }], kind: 'condition' }]
      }
    }
  });

  await expect(builder(page).locator('soql-builder-where')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'From' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Fields' })).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Limit' })).toHaveCount(0);
});

test('uses the selected nested WHERE projection instead of the root filter', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      where: {
        root: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'Acme'" }
        },
        conditions: []
      },
      scopeNavigation: {
        editableScope: {
          address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'where' }],
          kind: 'condition',
          queryAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
        },
        focusedAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'where' }],
        queryWorkspace: {
          canAddSubquery: false,
          canRemoveSubquery: false,
          canRemoveWhere: true,
          fields: ['Subject'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          queryAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
          sObject: 'Cases',
          where: {
            conditions: [
              {
                condition: {
                  compareValue: { type: 'BOOLEAN', value: 'false' },
                  field: { fieldName: 'IsClosed' },
                  operator: '='
                },
                index: 0
              }
            ]
          }
        },
        scopes: [
          {
            address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'where' }],
            kind: 'condition'
          }
        ]
      }
    }
  });

  await expect(
    builder(page).locator('soql-builder-where soql-search-select[data-where-select="field"]')
  ).toHaveJSProperty('value', 'IsClosed');
});

test('renders only the Limit editor for a selected LIMIT clause', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        editableScope: {
          address: [{ clause: 'limit' }],
          kind: 'limit',
          queryAddress: []
        },
        focusedAddress: [{ clause: 'limit' }],
        queryWorkspace: {
          canAddSubquery: true,
          canRemoveSubquery: false,
          canRemoveWhere: false,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Valid', value: 10 },
          queryAddress: [],
          sObject: 'Account',
          where: { conditions: [] }
        },
        scopes: [{ address: [{ clause: 'limit' }], kind: 'limit' }]
      }
    }
  });

  await expect(page.getByRole('spinbutton', { name: 'Limit' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'From' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Fields' })).toHaveCount(0);
  await expect(builder(page).locator('soql-builder-where')).toHaveCount(0);
});

test('uses the owning nested query limit for a directly selected LIMIT clause', async ({ page }) => {
  const queryAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true as const }];
  await mountBuilder(page, {
    query: {
      limit: { _tag: 'Valid', value: 100 },
      scopeNavigation: {
        editableScope: {
          address: [...queryAddress, { clause: 'limit' as const }],
          kind: 'limit',
          queryAddress
        },
        focusedAddress: [...queryAddress, { clause: 'limit' as const }],
        queryWorkspace: {
          canAddSubquery: false,
          canRemoveSubquery: false,
          canRemoveWhere: false,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Valid', value: 10 },
          queryAddress,
          sObject: 'Cases',
          where: { conditions: [] }
        },
        scopes: [{ address: [...queryAddress, { clause: 'limit' as const }], kind: 'limit' }]
      }
    }
  });

  await expect(page.getByRole('spinbutton', { name: 'Limit' })).toHaveJSProperty('value', '10');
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

  const picker = builder(page).locator('soql-search-select[name="subquerySObject"]');
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('disabled', '');
  await expect(picker.getByRole('combobox')).toBeDisabled();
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

  const picker = builder(page).locator('soql-search-select[name="subquerySObject"]');
  await expect(picker).toHaveAttribute('label', 'Add Subquery');
  await picker.getByRole('combobox').focus();
  await expect(picker.getByRole('option')).toHaveText(['Cases — Case']);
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

  const from = builder(page).locator('soql-search-select[name="sObject"]');
  await from.getByRole('combobox').focus();
  await expect(from.getByRole('option')).toHaveText(['Cases — Case', 'Contacts — Contact']);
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

  const from = builder(page).locator('soql-search-select[name="sObject"]');
  await from.getByRole('combobox').focus();
  await expect(from.getByRole('option')).toHaveText(['Cases — Case', 'Contacts — Contact']);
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
