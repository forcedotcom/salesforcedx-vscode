/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  activeQuickInputTextField,
  closeEditor,
  EDITOR_WITH_URI,
  executeCommandWithCommandPalette,
  executeExplorerContextMenuCommand,
  EXPLORER_INLINE_INPUT,
  focusMonacoInput,
  isDesktop,
  NOTIFICATION_LIST_ITEM,
  saveFile,
  selectAll,
  TAB,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { noOrgTest as test } from '../fixtures';

const starter = "System.debug('hello, world');";
const edited = "System.debug('saved changes');";
const unsaved = "System.debug('unsaved changes');";

test('opens the workspace anonymous Apex script without overwriting it', async ({ page, recordFlow }) => {
  test.setTimeout(90_000);
  await waitForVSCodeWorkbench(page);
  await waitForWorkspaceReady(page);

  const openScript = () =>
    executeCommandWithCommandPalette(page, packageNls['apexLog.command.createAnonymousApexScript']);
  const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/apex/anonymous.apex"]`);
  const tab = page.locator(TAB).filter({ hasText: /^anonymous\.apex$/ });
  const replaceContents = async (content: string) => {
    await focusMonacoInput(editor);
    await selectAll(page);
    await page.keyboard.type(content);
  };

  await recordFlow('open-anonymous-script', async () => {
    await test.step('create the starter script without executing it', async () => {
      await openScript();
      await expect(editor.locator('.view-lines')).toContainText(starter);
      await expect(page.locator(NOTIFICATION_LIST_ITEM).filter({ hasText: /anonymous apex executed/i })).toHaveCount(0);
    });

    await test.step('reopen the saved script', async () => {
      await replaceContents(edited);
      await expect(tab).toHaveClass(/\bdirty\b/);
      await saveFile(page);
      await expect(tab).not.toHaveClass(/\bdirty\b/);
      await closeEditor(page);
      await expect(tab).toHaveCount(0);
      if (isDesktop()) {
        await openScript();
      } else {
        await page.keyboard.press('Control+e');
      }
      await expect(editor.locator('.view-lines')).toContainText(edited);
    });

    await test.step('keep unsaved edits when opening the same script again', async () => {
      await replaceContents(unsaved);
      await expect(tab).toHaveClass(/\bdirty\b/);
      await openScript();
      await expect(tab).toHaveClass(/\bdirty\b/);
      await expect(tab).toHaveCount(1);
      await expect(editor.locator('.view-lines')).toContainText(unsaved);
    });

    await test.step('save the unsaved edits under a new name and reopen the original', async () => {
      await executeCommandWithCommandPalette(page, 'File: Save As...');
      const input = activeQuickInputTextField(page);
      await expect(input).toHaveValue(/anonymous\.apex$/);
      const originalPath = await input.inputValue();
      await input.fill(originalPath.replace(/anonymous\.apex$/, 'copied.apex'));
      await page.keyboard.press('Enter');
      await expect(page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/apex/copied.apex"] .view-lines`)).toContainText(
        unsaved
      );
      await openScript();
      await expect(editor.locator('.view-lines')).toContainText(edited);
    });

    await test.step('recreate the starter after renaming the script in Explorer', async () => {
      await executeCommandWithCommandPalette(page, 'File: Reveal Active File in Explorer View');
      await executeExplorerContextMenuCommand(page, /^anonymous\.apex\b/, /^Rename/);
      await page.locator(EXPLORER_INLINE_INPUT).fill('kept.apex');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('treeitem', { name: /^kept\.apex\b/ })).toBeVisible();
      await expect(page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/apex/kept.apex"] .view-lines`)).toContainText(
        edited
      );
      await openScript();
      await expect(editor.locator('.view-lines')).toContainText(starter);
    });
  });
});
