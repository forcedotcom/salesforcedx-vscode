/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { mountBuilder } from './helpers.js';

test('uses the CodeMirror source editor as the sole scope navigator', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      originalSoqlStatement: 'abc',
      scopeNavigation: {
        focusedAddress: [],
        spans: [
          { address: [], kind: 'query', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }], kind: 'fieldList', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'selectItem', range: { start: 0, end: 2 } }
        ],
        scopes: []
      }
    }
  });

  await expect(page.locator('.scope-navigator')).toHaveCount(0);
  await expect(page.locator('soql-source-editor .cm-content')).toHaveText('abc');
  await expect(page.locator('soql-source-editor .cm-scope-highlight')).toHaveText('abc');
});

test('focuses the smallest source scope at the CodeMirror cursor', async ({ page }) => {
  await mountBuilder(page, {
    query: {
      originalSoqlStatement: 'abc',
      scopeNavigation: {
        spans: [
          { address: [], kind: 'query', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }], kind: 'fieldList', range: { start: 0, end: 3 } },
          { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'selectItem', range: { start: 0, end: 2 } }
        ],
        scopes: []
      }
    }
  });

  const editor = page.locator('soql-source-editor .cm-content');
  await editor.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toContainEqual({ _tag: 'ScopeFocused', address: [{ clause: 'select' }, { selectItem: 1 }] });
});

test('uses the smallest duplicate source span as the highlight', async ({ page }) => {
  const subqueryAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
  await mountBuilder(page, {
    query: {
      originalSoqlStatement: '(ab)',
      scopeNavigation: {
        focusedAddress: [...subqueryAddress],
        spans: [
          { address: [...subqueryAddress], kind: 'subquery', range: { start: 0, end: 4 } },
          { address: [...subqueryAddress], kind: 'subquery', range: { start: 1, end: 3 } }
        ],
        scopes: []
      }
    }
  });

  await expect(page.locator('soql-source-editor .cm-scope-highlight')).toHaveText('ab');
});
