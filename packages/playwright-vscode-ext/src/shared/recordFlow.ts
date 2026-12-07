/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Page, TestInfo } from '@playwright/test';
import { startVideoRecording } from './videoUtils';

/** Record the flow without changing the workbench state prepared by setup. */
export const recordFlow = async (
  page: Page,
  testInfo: TestInfo,
  flowLabel: string,
  flow: () => Promise<void>
): Promise<void> => {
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
};
