/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Page, TestInfo } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { getVideoName, startVideoRecording } from './videoUtils';

/** Record after setup and attach before teardown, preserving any failure from the test steps. */
export const recordTestSteps = async (
  page: Page,
  testInfo: Pick<TestInfo, 'attach' | 'outputPath' | 'project' | 'titlePath' | 'retry'>,
  videoLabel: string,
  testSteps: () => Promise<void>,
  retryIndex?: number
): Promise<void> => {
  const videoName = getVideoName(testInfo, videoLabel, retryIndex);
  const stopRecording = await startVideoRecording(page, testInfo, videoName);
  try {
    await testSteps();
  } catch (flowError) {
    await stopRecording().catch(error =>
      Effect.runPromise(Effect.logWarning(`Could not finalize video ${videoName}`, error))
    );
    throw flowError;
  }
  await stopRecording();
};
