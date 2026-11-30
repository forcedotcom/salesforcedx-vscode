/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { createDesktopTest, createMinimalOrg, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

export const workspaceContextDesktopTest = createDesktopTest({
  fixturesDir: __dirname,
  recordVideo: false,
  orgAlias: MINIMAL_ORG_ALIAS,
  beforeLaunch: createMinimalOrg,
  additionalExtensionDirs: ['salesforcedx-vscode-org', 'salesforcedx-vscode-metadata', 'salesforcedx-vscode-apex-log'],
  testExtensionPaths: ['test/playwright/fixtureExtensions/workspaceContext'],
  userSettings: { 'salesforcedx-vscode-core.useMetadataExtensionCommands': false }
});
