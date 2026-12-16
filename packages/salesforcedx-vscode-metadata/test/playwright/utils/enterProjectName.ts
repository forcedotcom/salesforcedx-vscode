/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import { activeQuickInputTextField, activeQuickInputWidget } from '@salesforce/playwright-vscode-ext';

/**
 * Enter the project name in the Create Project name prompt.
 *
 * Wait for the prompt text itself, not just the quick-input widget: the widget stays visible from the
 * preceding template picker, so waiting on the widget alone lets keyboard input race ahead of the
 * name InputBox and get lost (observed on Windows CI: prompt left open with an empty textbox, so the
 * folder picker never opened). Fill the live input directly, then press Enter on that element.
 */
export const enterProjectName = async (page: Page, projectName: string): Promise<void> => {
  const prompt = activeQuickInputWidget(page).getByText(/Enter project name/);
  await expect(prompt, `Expected the project name prompt before entering ${projectName}`).toBeVisible({
    timeout: 30_000
  });

  const input = activeQuickInputTextField(page);
  await input.fill(projectName);
  await expect(input, `Project name input should be editable before confirming ${projectName}`).toBeEditable({
    timeout: 15_000
  });
  await input.press('Enter');

  await expect(prompt, `Project name prompt should close after confirming ${projectName}`).toBeHidden({
    timeout: 15_000
  });
};
