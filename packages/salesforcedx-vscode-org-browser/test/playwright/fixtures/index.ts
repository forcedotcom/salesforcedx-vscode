/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { flowTest as webTest } from '@salesforce/playwright-vscode-ext';
import { containerTest } from './containerFixtures';
import { test as desktopTest } from './desktopFixtures';

const isDesktop = process.env.VSCODE_DESKTOP === '1';
export const isContainer = process.env.VSCODE_CONTAINER === '1';

// Export the appropriate test based on environment (fixtures differ)
// expect is the same for both, so just re-export it directly
export const test = isDesktop ? desktopTest : webTest;

/** For specs unified across desktop, web, and the Code Builder container. */
export const sharedTest = isContainer ? containerTest : isDesktop ? desktopTest : webTest;

// Keep browser open on test failure when in debug mode
test.afterEach(async ({ page }, testInfo) => {
  if (process.env.DEBUG_MODE && testInfo.status !== 'passed') {
    console.log('\n🔍 DEBUG_MODE: Test failed - pausing to keep browser open.');
    console.log('Press Resume in Playwright Inspector or close browser to continue.');
    await page.pause();
  }
});
