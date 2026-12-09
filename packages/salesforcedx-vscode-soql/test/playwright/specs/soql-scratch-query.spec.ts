/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test as webTest } from '@playwright/test';
import {
  activeQuickInputTextField,
  closeAllEditors,
  closeEditor,
  EDITOR_WITH_URI,
  executeCommandWithCommandPalette,
  EXPLORER_INLINE_INPUT,
  focusMonacoInput,
  isDesktop,
  revealActiveFileInExplorer,
  saveFile,
  TAB,
  verifyCommandExists,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { openNamedQueryInBuilder } from '../fixtures';
import { noOrgDesktopTest } from '../fixtures/desktopFixtures';
import { replaceSoqlQuery, soqlTextEditor } from '../fixtures/soqlEditor';

const test = isDesktop() ? noOrgDesktopTest : webTest;
const savedQuery = 'SELECT Id FROM Account';
const unsavedQuery = 'SELECT Id, Name FROM Contact';

test('opens and preserves the workspace query in SOQL Builder', async ({ page }) => {
  test.setTimeout(90_000);
  await test.step('wait for SOQL workbench and workspace readiness', async () => {
    await waitForVSCodeWorkbench(page);
    await waitForWorkspaceReady(page);
    await verifyCommandExists(page, packageNls.soql_open_new_builder);
  });

  const openBuilder = () => executeCommandWithCommandPalette(page, packageNls.soql_open_new_builder);
  const toggleEditor = () => page.getByRole('button', { name: packageNls.soql_builder_toggle }).click();
  const builder = page.frameLocator('iframe.webview.ready').frameLocator('#active-frame').locator('#main');
  const queryTab = page.locator(TAB).filter({ hasText: /^query\.soql$/ });
  const editor = soqlTextEditor(page, 'query');

  await test.step('open the builder with a blank workspace file on first launch', async () => {
    await openBuilder();
    await expect(queryTab).toHaveCount(1);
    await expect(builder).toBeVisible({ timeout: 20_000 });
    await toggleEditor();
    await expect(editor.locator('.view-line')).toHaveText('');
  });

  await test.step('enter, verify, and save the scratch query', async () => {
    await replaceSoqlQuery(editor, savedQuery);
    await saveFile(page);
    await closeAllEditors(page);
  });

  await test.step('reopen the saved query and enter unsaved edits', async () => {
    await openBuilder();
    await expect(builder).toBeVisible();
    await toggleEditor();
    await expect(editor.locator('.view-lines')).toContainText(savedQuery);
    await replaceSoqlQuery(editor, unsavedQuery);
    await expect(queryTab.filter({ visible: true }).first()).toHaveClass(/\bdirty\b/);
  });

  await test.step('keep unsaved edits on another launch', async () => {
    await openBuilder();
    await expect(builder).toBeVisible();
    await toggleEditor();
    await expect(editor.locator('.view-lines')).toContainText(unsavedQuery);
  });

  await test.step('save a named copy and reopen the saved scratch query', async () => {
    await openBuilder();
    await expect(builder).toBeVisible();
    await executeCommandWithCommandPalette(page, 'File: Save As...');
    const input = activeQuickInputTextField(page);
    await expect(input).toHaveValue(/query\.soql$/);
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
    await expect(queryTab.first()).toHaveClass(/\bdirty\b/);

    await executeCommandWithCommandPalette(page, 'File: Save As...');
    await expect(input).toHaveValue(/query\.soql$/);
    const originalPath = await input.inputValue();
    await input.fill(originalPath.replace(/query\.soql$/, 'copied.soql'));
    await page.keyboard.press('Enter');

    await expect(page.locator(TAB).filter({ hasText: /^copied\.soql$/ })).toBeVisible();
    await revealActiveFileInExplorer(page);
    await closeEditor(page);
    await page.getByRole('treeitem', { name: 'copied.soql', exact: true }).click();
    await expect(page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/soql/copied.soql"] .view-lines`)).toContainText(
      unsavedQuery
    );
    await openBuilder();
    await expect(builder).toBeVisible();
    await toggleEditor();
    await expect(editor.locator('.view-lines')).toContainText(savedQuery);
  });

  await test.step('start blank after preserving the scratch query by renaming it', async () => {
    await focusMonacoInput(editor);
    await revealActiveFileInExplorer(page, { preserveSelection: true });
    await page.getByRole('treeitem', { name: /^query\.soql\b/ }).click();
    await page.keyboard.press(isDesktop() && process.platform === 'darwin' ? 'Enter' : 'F2');
    await page.locator(EXPLORER_INLINE_INPUT).fill('kept.soql');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('treeitem', { name: /^kept\.soql\b/ })).toBeVisible();
    await expect(page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/soql/kept.soql"] .view-lines`)).toContainText(
      savedQuery
    );

    await openBuilder();
    await expect(builder).toBeVisible();
    await toggleEditor();
    await expect(editor.locator('.view-line')).toHaveText('');
  });

  await test.step('open a separately named query in the builder', async () => {
    await closeAllEditors(page);
    await openNamedQueryInBuilder(page, 'namedQuery');
    await expect(page.locator(TAB).filter({ hasText: /^namedQuery\.soql$/ })).toHaveCount(1);
    await expect(builder).toBeVisible();
  });
});
