/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Page } from '@playwright/test';
import { executeCommandWithCommandPalette } from '../pages/commands';
import { saveFile, selectAll } from '../pages/nativeCommands';
import { focusMonacoInput } from './focusMonacoInput';
import { EDITOR_WITH_URI } from './locators';

/** Open the workspace script and replace its contents so tests can share a persistent workspace. */
export const openAnonymousApexScript = async (page: Page, content: string): Promise<void> => {
  await executeCommandWithCommandPalette(page, 'SFDX: Open Anonymous Apex Script');
  const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="/scripts/apex/anonymous.apex"]`);
  await editor.waitFor({ state: 'visible', timeout: 15_000 });
  await focusMonacoInput(editor);
  await selectAll(page);
  await page.keyboard.type(content);
  await saveFile(page);
};
