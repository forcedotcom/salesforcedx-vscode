/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { test as base } from '@playwright/test';
import { startVideoRecording } from '../shared/videoUtils';
import { waitForExtensionsActivated } from '../utils/workflows';

/** Records only the callback; callers finish setup first and keep cleanup outside it. */
export const flowTest = base.extend<{
  recordFlow: (flowLabel: string, flow: () => Promise<void>) => Promise<void>;
}>({
  recordFlow: async ({ page }, use, testInfo) => {
    await use(async (flowLabel, flow) => {
      // Activation opens the first-run walkthrough; finish it before recording or typing into the tree.
      await waitForExtensionsActivated(page);
      const videoName = [testInfo.project.name, ...testInfo.titlePath, flowLabel, `retry-${testInfo.retry}`]
        .join('-')
        .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
        .replaceAll(/^-+|-+$/g, '');
      const stopRecording = await startVideoRecording(page, testInfo, videoName);
      try {
        await flow();
      } finally {
        await stopRecording();
      }
    });
  }
});
