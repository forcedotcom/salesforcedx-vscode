/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { createDesktopTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

const desktopOptions = {
  fixturesDir: __dirname,
  recordVideo: false,
  additionalExtensionDirs: ['salesforcedx-vscode-metadata', 'salesforcedx-vscode-apex-log']
};

export const desktopTest = createDesktopTest({ ...desktopOptions, orgAlias: MINIMAL_ORG_ALIAS });
export const noOrgDesktopTest = createDesktopTest(desktopOptions);
