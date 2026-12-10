/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test as webTest } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDesktopTest } from '../../../src/fixtures/createDesktopTest';
import { openCommandPalette } from '../../../src/pages/commands';
import { recordTestSteps } from '../../../src/shared/recordTestSteps';
import { saveScreenshot } from '../../../src/shared/screenshotUtils';
import { closeWelcomeTabs, waitForVSCodeWorkbench } from '../../../src/utils/helpers';
import { activeQuickInputTextField } from '../../../src/utils/quickInput';

const test =
  process.env.VSCODE_DESKTOP === '1'
    ? createDesktopTest({ fixturesDir: `${__dirname}/../fixtures`, recordVideo: false })
    : webTest;

test.use({ video: 'off' });

const title = 'finalizes passing and failing recordings before page teardown and permits explicit screenshots';

test(title, async ({ context, page }, testInfo) => {
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);

  await recordTestSteps(page, testInfo, 'pass-flow', async () => {
    await openCommandPalette(page);
    await expect(activeQuickInputTextField(page), 'Recording should capture the open command palette').toBeVisible();
    const screenshotPath = await saveScreenshot(page, 'explicit-recording.png');
    await testInfo.attach('Explicit screenshot', { path: screenshotPath, contentType: 'image/png' });
  });

  await expect(
    recordTestSteps(page, testInfo, 'fail-flow', async () => {
      await page.keyboard.press('Escape');
      await expect(
        activeQuickInputTextField(page),
        'Failing recording should capture the closed palette'
      ).not.toBeVisible();
      throw new Error('Test body failed');
    })
  ).rejects.toThrow('Test body failed');

  const flowError = new Error('Flow failed before attachment');
  const attachmentError = new Error('Video attachment failed');
  const attemptedAttachments: string[] = [];
  const failingTestInfo = {
    project: testInfo.project,
    titlePath: testInfo.titlePath,
    retry: testInfo.retry,
    outputPath: (...segments: string[]) => testInfo.outputPath(...segments),
    attach: (name: string) => {
      attemptedAttachments.push(name);
      return Promise.reject(attachmentError);
    }
  };
  await expect(recordTestSteps(page, failingTestInfo, 'both-fail', () => Promise.reject(flowError))).rejects.toBe(
    flowError
  );
  await expect(recordTestSteps(page, failingTestInfo, 'attachment-fails', () => Promise.resolve())).rejects.toBe(
    attachmentError
  );
  expect(attemptedAttachments).toEqual([
    expect.stringContaining(`-both-fail-retry-${testInfo.retry}`),
    expect.stringContaining(`-attachment-fails-retry-${testInfo.retry}`)
  ]);

  expect(page.isClosed(), 'Videos should finalize before the page closes').toBe(false);
  expect(testInfo.attachments, 'The explicit screenshot should be attached').toContainEqual(
    expect.objectContaining({
      name: 'Explicit screenshot',
      contentType: 'image/png',
      path: expect.stringContaining('.png')
    })
  );

  // Use a blank browser page because the desktop workbench restricts media sources.
  const playbackPage = await context.newPage();
  const verifyRecording = async (videoLabel: string) => {
    const name = `${testInfo.project.name}-recording.headless.spec.ts-${title.replaceAll(' ', '-')}-${videoLabel}-retry-${testInfo.retry}`;
    const original = await readFile(testInfo.outputPath(`${name}.webm`));
    // Playwright copies attachments to a separate path; that copy need not have the raw basename.
    const attachmentPaths = testInfo.attachments.flatMap(attachment =>
      attachment.name === name && attachment.contentType === 'video/webm' && attachment.path ? [attachment.path] : []
    );
    expect(attachmentPaths, `${name} should have one video attachment`).toHaveLength(1);
    const attachments = await Promise.all(attachmentPaths.map(async path => (await readFile(path)).equals(original)));
    expect(attachments, `${name} attachment should match the exact output file`).toEqual([true]);

    const frames = await playbackPage.evaluate(async base64 => {
      const video = document.createElement('video');
      video.muted = true;
      video.src = `data:video/webm;base64,${base64}`;
      await Promise.all([
        new Promise<void>((resolve, reject) => {
          video.onended = () => resolve();
          video.onerror = () => reject(new Error(video.error?.message));
        }),
        video.play()
      ]);
      return video.getVideoPlaybackQuality().totalVideoFrames;
    }, original.toString('base64'));
    expect(frames, `${name} should play to the end and decode video frames`).toBeGreaterThan(0);
  };

  await verifyRecording('pass-flow');
  await verifyRecording('fail-flow');
});
