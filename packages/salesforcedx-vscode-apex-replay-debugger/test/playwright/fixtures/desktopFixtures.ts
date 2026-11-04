/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { createDesktopTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

const APEX_LANGUAGE_SERVER_EXTENSION_ID = 'salesforce.apex-language-server-extension';

export const desktopTest = createDesktopTest({
  fixturesDir: __dirname,
  orgAlias: MINIMAL_ORG_ALIAS,
  // The Replay Debugger declares this as an extension dependency, but development-extension
  // launches do not install marketplace dependencies automatically.
  marketplaceExtensions: ['salesforce.apex-language-server-extension'],
  additionalExtensionDirs: [
    'salesforcedx-vscode-core',
    'salesforcedx-vscode-apex-log',
    'salesforcedx-vscode-apex-testing',
    'salesforcedx-vscode-metadata'
  ],
  marketplaceExtensions: [APEX_LANGUAGE_SERVER_EXTENSION_ID],
  minimumMarketplaceExtensionVersions: { [APEX_LANGUAGE_SERVER_EXTENSION_ID]: '0.12.0' },
  disableOtherExtensions: false,
  recordVideo: false,
  userSettings: {
    'git.terminalAuthentication': false,
    'git.autofetch': false,
    'salesforcedx-vscode-core.useMetadataExtensionCommands': true
  }
});
