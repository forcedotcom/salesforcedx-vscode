/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { test as base } from '@playwright/test';
import { recordTestSteps } from '../shared/recordTestSteps';
import { waitForExtensionsActivated } from '../utils/workflows';

/** Records only the callback; callers finish setup first and keep cleanup outside it. */
export const flowTest = base.extend<{
  recordFlow: (videoLabel: string, flow: () => Promise<void>) => Promise<void>;
}>({
  recordFlow: async ({ page }, use, testInfo) => {
    await use(async (videoLabel, flow) => {
      // Activation opens the first-run walkthrough; finish it before recording or typing into the tree.
      await waitForExtensionsActivated(page);
      await recordTestSteps(page, testInfo, videoLabel, flow);
    });
  }
});
