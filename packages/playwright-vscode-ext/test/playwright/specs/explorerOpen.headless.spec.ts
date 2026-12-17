/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { openFileFromExplorerTree } from '../../../src/utils/fileHelpers';
import { isDesktop } from '../../../src/utils/helpers';
import { EDITOR, QUICK_INPUT_WIDGET } from '../../../src/utils/locators';

test('Explorer opens a file when a compact folder loads its child folder asynchronously', async ({ page }) => {
  test.skip(isDesktop(), 'Browser DOM harness for the Explorer');
  await page.setContent(`
    <div class="monaco-workbench" tabindex="0">Workbench</div>
    <div class="quick-input-widget" hidden>
      <input class="input" value=">" />
      <div class="quick-input-list" role="listbox">
        <div class="monaco-list-row" role="option" aria-label="File: Focus on Files Explorer">File: Focus on Files Explorer</div>
      </div>
    </div>
    <div role="tree" aria-label="Files Explorer" hidden>
      <div role="treeitem" aria-label="force-app/main/default" aria-expanded="false">force-app/main/default</div>
      <div role="treeitem" aria-expanded="false" hidden>classes</div>
      <div role="treeitem" hidden>PagedResult.cls</div>
    </div>
    <div class="monaco-editor" data-uri="file:///force-app/main/default/classes/PagedResult.cls" hidden>PagedResult</div>
  `);
  await page.evaluate(
    ({ editorSelector, paletteSelector }) => {
      const palette = document.querySelector<HTMLElement>(paletteSelector)!;
      const tree = document.querySelector<HTMLElement>('[role="tree"]')!;
      const [compact, classes, file] = tree.querySelectorAll<HTMLElement>('[role="treeitem"]');
      document.addEventListener('keydown', event => {
        if (event.key === 'F1') palette.hidden = false;
      });
      palette.querySelector('[role="option"]')!.addEventListener('click', () => {
        palette.hidden = true;
        tree.hidden = false;
      });
      compact.addEventListener('click', () => {
        compact.setAttribute('aria-expanded', 'true');
        // Like the remote Explorer, the parent reports expanded before its children arrive.
        window.setTimeout(() => {
          classes.hidden = false;
        }, 1000);
      });
      classes.addEventListener('click', () => {
        classes.setAttribute('aria-expanded', 'true');
        file.hidden = false;
      });
      file.addEventListener('dblclick', () => {
        document.querySelector<HTMLElement>(editorSelector)!.hidden = false;
      });
    },
    { editorSelector: EDITOR, paletteSelector: QUICK_INPUT_WIDGET }
  );

  await openFileFromExplorerTree(page, 'PagedResult.cls', ['force-app', 'main', 'default', 'classes']);

  await expect(page.getByText('PagedResult', { exact: true })).toBeVisible();
});
