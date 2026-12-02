/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mergeTests } from '@playwright/test';
import { createDesktopTest, DREAMHOUSE_ORG_ALIAS, flowTest } from '@salesforce/playwright-vscode-ext';

// all tests use dreamhouse org
// window.dialogStyle: custom routes showWarningMessage({ modal: true }) (overwrite confirmation)
// through VS Code's DOM (.monaco-dialog-box) instead of Electron's native dialog, which Playwright can't reach
export const test = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    orgAlias: DREAMHOUSE_ORG_ALIAS,
    recordVideo: false,
    userSettings: { 'window.dialogStyle': 'custom' }
  }),
  flowTest
);
