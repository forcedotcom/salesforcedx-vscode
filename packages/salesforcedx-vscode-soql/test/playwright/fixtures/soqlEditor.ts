/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Locator, type Page } from '@playwright/test';
import {
  activeQuickInputTextField,
  EDITOR_WITH_URI,
  executeCommandWithCommandPalette,
  focusMonacoInput,
  selectAll,
  selectFirstQuickInputOption
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';

export const soqlTextEditor = (page: Page, name: string): Locator =>
  page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/soql/${name}.soql"]`);

export const createSoqlFile = async (page: Page, name: string): Promise<void> => {
  await executeCommandWithCommandPalette(page, packageNls.soql_open_new_text_editor);
  const input = activeQuickInputTextField(page);
  await input.fill(name);
  await input.press('Enter');
  await selectFirstQuickInputOption(page);
  await expect(
    page.getByRole('tab', { name: `${name}.soql`, exact: true, selected: true }),
    `${name}.soql should open as the active tab`
  ).toBeVisible({ timeout: 20_000 });
};

export const replaceSoqlQuery = async (editor: Locator, query: string): Promise<void> => {
  const page = editor.page();
  await expect(editor, 'the SOQL text editor should be visible').toBeVisible();
  await focusMonacoInput(editor);
  await selectAll(page, { preserveSelection: true });
  await page.keyboard.insertText(query);
  await expect(editor.locator('.view-line'), 'the SOQL text editor should contain exactly the query').toHaveText([query]);
};

export const selectInlineSoql = async (page: Page, apexClass: string, query: string): Promise<void> => {
  const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="/${apexClass}.cls"]`);
  const inlineQuery = `[${query}]`;
  const line = editor.locator('.view-line').filter({ hasText: inlineQuery });
  await expect(line, 'the Apex editor should contain the full bracketed query').toHaveText(inlineQuery);
  await line.click();
  await page.keyboard.press('End');
  // Monaco's first Home from the end of the line stops at the first non-whitespace character.
  await page.keyboard.press('Shift+Home');

  const selectedText = await editor.locator('.native-edit-context:focus, textarea.inputarea:focus').evaluate(input => {
    // Read Monaco's copy payload without touching the system clipboard.
    const clipboardData = new DataTransfer();
    input.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  expect(selectedText, 'the Apex editor should select exactly the bracketed query').toBe(inlineQuery);
};
