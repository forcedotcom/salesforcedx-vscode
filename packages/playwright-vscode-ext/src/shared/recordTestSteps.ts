/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Page, TestInfo } from '@playwright/test';
import { getEnvironmentVariable } from '../utils/environment';
import { startVideoRecording } from './videoUtils';

/** Record video while the supplied test steps run, using the workbench prepared by setup. */
export const recordTestSteps = async (
  page: Page,
  testInfo: TestInfo,
  videoLabel: string,
  testSteps: () => Promise<void>
): Promise<void> => {
  // Playwright resets its retry counter in the CI --last-failed invocation.
  const retryOffset = getEnvironmentVariable('E2E_LAST_FAILED') === '1' ? testInfo.project.retries + 1 : 0;
  const videoName = [testInfo.project.name, ...testInfo.titlePath, videoLabel, `retry-${retryOffset + testInfo.retry}`]
    .join('-')
    .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  const stopRecording = await startVideoRecording(page, testInfo, videoName);
  try {
    await testSteps();
  } finally {
    await stopRecording();
  }
};
