/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, fieldsSelect, fromSelect, mountBuilder, selectValue } from './helpers.js';

test('dispatches typed actions through VSCode Elements public APIs', async ({ page }) => {
  await mountBuilder(page, { query: { sObject: 'Account' } });

  await test.step('selects an object and fields through the public value contract', async () => {
    await selectValue(fromSelect(page), 'Contact');
    await selectValue(fieldsSelect(page), ['Id', 'Name']);
  });

  await test.step('records the typed actions in dispatch order', async () => {
    await expect
      .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
      .toEqual([
        { _tag: 'ObjectSelected', objectName: 'Contact' },
        { _tag: 'FieldsSelected', fieldNames: ['Id', 'Name'] }
      ]);
  });
});

test('dispatches an SObject selection as an immediate subquery insertion', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      objects: [
        { label: 'Account', name: 'Account', queryable: true },
        { label: 'Account Feed', name: 'AccountFeed', queryable: true }
      ]
    },
    query: {
      sObject: 'Account',
      scopeNavigation: {
        focusedAddress: [],
        queryWorkspace: {
          canAddSubquery: true,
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

  await selectValue(builder(page).locator('vscode-single-select[name="subquerySObject"]'), 'AccountFeed');

  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'SubqueryAdded', childSObject: 'AccountFeed', parentSObject: 'Account', scopeAddress: [] }]);
});
