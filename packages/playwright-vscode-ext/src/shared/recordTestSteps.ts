/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Page, TestInfo } from '@playwright/test';
import { getVideoName, startVideoRecording } from './videoUtils';

/** Record video while the supplied test steps run, using the workbench prepared by setup. */
export const recordTestSteps = async (
  page: Page,
  testInfo: TestInfo,
  videoLabel: string,
  testSteps: () => Promise<void>,
  retryIndex?: number
): Promise<void> => {
  const stopRecording = await startVideoRecording(page, testInfo, getVideoName(testInfo, videoLabel, retryIndex));
  try {
    await testSteps();
  } finally {
    await stopRecording();
  }
};
