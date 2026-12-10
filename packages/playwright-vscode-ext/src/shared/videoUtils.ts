/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page, type TestInfo } from '@playwright/test';

export const getVideoName = (
  testInfo: Pick<TestInfo, 'titlePath' | 'retry'> & { project: Pick<TestInfo['project'], 'name'> },
  videoLabel: string,
  retryIndex = testInfo.retry
): string =>
  [testInfo.project.name, ...testInfo.titlePath, videoLabel, `retry-${retryIndex}`]
    .join('-')
    .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

/** Start after setup and stop before page teardown. Callers observing frame timestamps handle their own frame waits. */
export const startVideoRecording = async (
  page: Page,
  testInfo: Pick<TestInfo, 'attach' | 'outputPath'>,
  name = 'flow',
  onFrameTimestamp?: (timestamp: number) => void
): Promise<() => Promise<void>> => {
  const videoPath = testInfo.outputPath(`${name}.webm`);
  let hasRecordedFrame = false;
  await page.screencast.start({
    path: videoPath,
    size: { width: 1920, height: 1080 },
    onFrame: ({ timestamp }) => {
      hasRecordedFrame = true;
      onFrameTimestamp?.(timestamp);
      return Promise.resolve();
    }
  });
  return async () => {
    try {
      if (!onFrameTimestamp) {
        // Short flows can finish before Chromium delivers the first frame to the recorder.
        await expect
          .poll(() => hasRecordedFrame, {
            message: 'Video should receive a frame before finalization',
            timeout: 10_000
          })
          .toBe(true);
      }
    } finally {
      await page.screencast.stop();
      await testInfo.attach(name, { path: videoPath, contentType: 'video/webm' });
    }
  };
};
