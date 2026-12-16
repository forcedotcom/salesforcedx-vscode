/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, mountBuilder } from './helpers.js';

test('renders a model-derived scope highlight and supports keyboard scope focus', async ({ page }) => {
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

  const navigation = builder(page).locator('.scope-navigator');
  const preview = navigation.getByTestId('query-preview');
  await expect(preview).toHaveText('abc');
  await expect(preview.locator('.scope-highlight')).toHaveCount(1);
  await expect(preview.locator('.scope-highlight')).toHaveAttribute('data-focused-scope-kind', 'query');
  await preview.focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'ScopeFocused',
      address: [{ clause: 'select' }]
    });
});

test('focuses the smallest scope at the clicked text offset', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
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
        scopes: []
      }
    }
  });

  const point = await builder(page).evaluate(host => {
    const preview = host.shadowRoot?.querySelector('[data-testid="query-preview"]');
    const text = [...(preview?.childNodes ?? [])].find(
      node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('abc')
    );
    if (text === undefined) throw new Error('Expected navigator text node');
    const range = document.createRange();
    range.setStart(text, 2);
    range.setEnd(text, 3);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);

  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({
      _tag: 'ScopeFocused',
      address: [{ clause: 'select' }, { selectItem: 1 }]
    });
});

test('clears scope focus when the navigator gutter is clicked', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        text: 'SELECT\n  Id\nFROM Account',
        spans: [{ address: [{ clause: 'select' }], kind: 'fieldList', range: { start: 0, end: 11 } }],
        scopes: []
      }
    }
  });

  const point = await builder(page).evaluate(host => {
    const preview = host.shadowRoot?.querySelector<HTMLElement>('[data-testid="query-preview"]');
    const text = [...(preview?.childNodes ?? [])].find(
      node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('Id')
    );
    if (!preview || !text) throw new Error('Expected navigator text node');
    const range = document.createRange();
    range.setStart(text, text.textContent?.indexOf('Id') ?? 0);
    range.setEnd(text, (text.textContent?.indexOf('Id') ?? 0) + 2);
    const previewRect = preview.getBoundingClientRect();
    return { x: previewRect.right - 2, y: previewRect.bottom - 2 };
  });

  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'ScopeFocusCleared' }]);
});

test('clearing a selected subquery never dispatches its removal', async ({ page }) => {
  const subqueryAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true as const }];
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        editableScope: {
          address: [...subqueryAddress, { clause: 'select' as const }],
          fields: ['Id'],
          kind: 'fieldList',
          queryAddress: subqueryAddress
        },
        focusedAddress: subqueryAddress,
        queryWorkspace: {
          canAddSubquery: false,
          canRemoveSubquery: true,
          canRemoveWhere: false,
          fields: ['Id'],
          hasChildSubqueries: false,
          limit: { _tag: 'Empty' },
          queryAddress: subqueryAddress,
          sObject: 'Cases',
          where: { conditions: [] }
        },
        text: 'SELECT\n  (SELECT Id FROM Cases)\nFROM Account',
        spans: [{ address: subqueryAddress, kind: 'subquery', range: { start: 9, end: 31 } }],
        scopes: []
      }
    }
  });

  await expect(page.getByRole('button', { name: 'Remove Subquery' })).toBeVisible();
  const point = await builder(page).evaluate(host => {
    const preview = host.shadowRoot?.querySelector<HTMLElement>('[data-testid="query-preview"]');
    const walker = preview ? document.createTreeWalker(preview, NodeFilter.SHOW_TEXT) : undefined;
    let text = walker?.nextNode();
    while (text && !text.textContent?.includes('Id')) text = walker?.nextNode();
    if (!preview || !text) throw new Error('Expected navigator text node');
    const range = document.createRange();
    range.setStart(text, text.textContent?.indexOf('Id') ?? 0);
    range.setEnd(text, (text.textContent?.indexOf('Id') ?? 0) + 2);
    const previewRect = preview.getBoundingClientRect();
    return { x: previewRect.right - 2, y: previewRect.bottom - 2 };
  });

  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'ScopeFocusCleared' }]);
});

test('clears scope focus when Escape is pressed in the navigator', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: [{ clause: 'select' }],
        text: 'SELECT Id',
        spans: [{ address: [{ clause: 'select' }], kind: 'fieldList', range: { start: 0, end: 9 } }],
        scopes: []
      }
    }
  });

  await builder(page).getByTestId('query-preview').focus();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toEqual([{ _tag: 'ScopeFocusCleared' }]);
});

test('uses the smallest duplicate span as the scope highlight', async ({ page }) => {
  const subqueryAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: [...subqueryAddress],
        text: '(ab)',
        spans: [
          { address: [...subqueryAddress], kind: 'subquery', range: { start: 0, end: 4 } },
          { address: [...subqueryAddress], kind: 'subquery', range: { start: 1, end: 3 } }
        ],
        scopes: []
      }
    }
  });

  const preview = builder(page).getByTestId('query-preview');
  await expect(preview).toHaveText('(ab)');
  await expect(preview.locator('.scope-highlight')).toHaveText('ab');
});

test('uses the full clause span when the root WHERE scope is focused', async ({ page }) => {
  const whereAddress = [{ clause: 'where' }] as const;
  await mountBuilder(page, {
    query: {
      scopeNavigation: {
        focusedAddress: whereAddress,
        text: "WHERE Name = 'Acme'",
        spans: [
          { address: whereAddress, kind: 'condition', range: { start: 6, end: 19 } },
          { address: whereAddress, kind: 'condition', range: { start: 0, end: 19 } }
        ],
        scopes: [{ address: whereAddress, kind: 'condition' }]
      }
    }
  });

  await expect(builder(page).getByTestId('query-preview').locator('.scope-highlight')).toHaveText(
    "WHERE Name = 'Acme'"
  );
});
