/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Page, TestInfo } from '@playwright/test';
import { recordTestSteps } from '@salesforce/playwright-vscode-ext';

/** Call after setup and finish recording before any cleanup. */
export const recordMetadataFlow = (page: Page, testInfo: TestInfo, flowLabel: string, flow: () => Promise<void>) =>
  recordTestSteps(page, testInfo, flowLabel, flow, testInfo.retry);
