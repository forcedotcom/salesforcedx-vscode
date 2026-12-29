/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mergeTests } from '@playwright/test';
import { createDesktopTest, flowTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

export const auraEnabledDesktopTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    orgAlias: MINIMAL_ORG_ALIAS,
    recordVideo: false,
    marketplaceExtensions: ['salesforce.apex-language-server-extension'],
    disableOtherExtensions: false,
    additionalExtensionDirs: ['salesforcedx-vscode-core', 'salesforcedx-vscode-apex', 'salesforcedx-vscode-metadata'],
    userSettings: { 'workbench.editor.enablePreview': false }
  }),
  flowTest
);
