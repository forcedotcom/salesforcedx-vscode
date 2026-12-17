/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mergeTests } from '@playwright/test';
import { createDesktopTest, flowTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';

/** Desktop test that lights up a real default org so commands actually execute and emit telemetry. */
export const orgDesktopWithOrgTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    orgAlias: MINIMAL_ORG_ALIAS,
    additionalExtensionDirs: ['salesforcedx-vscode-core']
  }),
  flowTest
);
