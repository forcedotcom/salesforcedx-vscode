/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { createDesktopTest, MINIMAL_ORG_ALIAS, waitForExtensionsActivated } from '@salesforce/playwright-vscode-ext';

export const desktopTest = createDesktopTest({
  fixturesDir: __dirname,
  orgAlias: MINIMAL_ORG_ALIAS,
  // The Replay Debugger declares this as an extension dependency, but development-extension
  // launches do not install marketplace dependencies automatically.
  marketplaceExtensions: ['salesforce.apex-language-server-extension'],
  additionalExtensionDirs: [
    'salesforcedx-vscode-core',
    'salesforcedx-vscode-apex',
    'salesforcedx-vscode-apex-log',
    'salesforcedx-vscode-apex-testing',
    'salesforcedx-vscode-metadata'
  ],
  disableOtherExtensions: false,
  recordVideo: false,
  userSettings: {
    'git.terminalAuthentication': false,
    'git.autofetch': false,
    'salesforcedx-vscode-core.useMetadataExtensionCommands': true
  }
});

// The Apex Language Server starts on `onStartupFinished`. Wait for that activation before specs create
// and open Apex files; otherwise its client misses their didOpen events and cannot provide breakpoint metadata.
desktopTest.beforeEach(async ({ page }) => waitForExtensionsActivated(page));
