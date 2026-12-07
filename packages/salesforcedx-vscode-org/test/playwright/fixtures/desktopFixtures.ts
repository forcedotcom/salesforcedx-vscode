/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mergeTests } from '@playwright/test';
import { createDesktopTest, flowTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

/** `sfdx-project.json` workspace, no `.sfdx/config.json` — palette assertions do not need a real org */
export const orgDesktopTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    additionalExtensionDirs: ['salesforcedx-vscode-core']
  }),
  flowTest
);

/** Isolates extension-host Salesforce config so no user or CI target Dev Hub is visible. */
export const orgDesktopMissingDevHubTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    additionalExtensionDirs: ['salesforcedx-vscode-core'],
    testExtensionPaths: ['test/playwright/fixtureExtensions/missingDevHub']
  }),
  flowTest
);

/** Same workspace with the minimal scratch org set as default (`.sfdx/config.json` target-org),
 * so default-org context keys (e.g. `sf:default_org_deletable`) are populated.
 * `window.dialogStyle: custom` routes the logout confirm modal through VS Code's DOM renderer so
 * the real-logout step can click its confirm button (the cancel steps only press Escape). */
export const orgDesktopMinimalDefaultTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    additionalExtensionDirs: ['salesforcedx-vscode-core'],
    orgAlias: MINIMAL_ORG_ALIAS,
    userSettings: { 'window.dialogStyle': 'custom' }
  }),
  flowTest
);

/** Minimal-scratch-default fixture that also routes `showWarningMessage({ modal: true })` through VS Code's
 * DOM (`.monaco-dialog-box`) so Playwright can click/dismiss the `PromptService.confirmOrThrow` modal
 * (org list clean). Native Electron dialogs are inaccessible to Playwright. */
export const orgDesktopMinimalDefaultCustomDialogTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    additionalExtensionDirs: ['salesforcedx-vscode-core'],
    orgAlias: MINIMAL_ORG_ALIAS,
    userSettings: {
      'window.dialogStyle': 'custom'
    }
  }),
  flowTest
);
