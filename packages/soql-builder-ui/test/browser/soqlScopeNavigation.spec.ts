/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, mountBuilder } from './helpers.js';

test('renders model-derived scopes and focuses the selected scope', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: [],
        text: 'abc',
        spans: [
          { address: [], kind: 'query', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }], kind: 'fieldList', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'selectItem', range: { start: 0, end: 2 } },
          {
            address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
            kind: 'subquery',
            range: { start: 0, end: 1 }
          }
        ],
        scopes: [
          { address: [], kind: 'query' },
          { address: [{ clause: 'select' }], kind: 'fieldList' },
          { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'selectItem' },
          { address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }], kind: 'subquery' }
        ]
      }
    }
  });

  const navigation = builder(page).getByRole('status', { name: 'Editor Scope' });
  const fragments = navigation.locator('.scope-fragment');
  await expect(fragments).toHaveCount(3);
  await expect(navigation.getByRole('button')).toHaveCount(0);
  await Promise.all(
    [0, 1, 2].flatMap(index => [
      expect(fragments.nth(index)).toHaveAttribute('aria-current', 'true'),
      expect(fragments.nth(index)).toHaveAttribute('data-focused-scope-kind', 'query')
    ])
  );
  await fragments.first().click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'ScopeFocused',
      address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    });
});
