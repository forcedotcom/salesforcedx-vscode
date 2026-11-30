/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { runTest } from '../../runTest';
import * as Effect from 'effect/Effect';
import {
  closeWelcomeTabs,
  createDesktopTest,
  ensureSecondarySideBarHidden,
  startVideoRecording,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady
} from '@salesforce/playwright-vscode-ext';
import { randomUUID } from 'node:crypto';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';

export const WORKSPACE_TELEMETRY_TAG = `workspace-handler-${randomUUID()}`;

const baseTest = createDesktopTest({
  fixturesDir: __dirname,
  // Development mode diverts both production exporters to the local capture server.
  useVsix: false,
  recordVideo: false,
  additionalExtensionDirs: ['salesforcedx-vscode-core'],
  disableOtherExtensions: false,
  userSettings: {
    'chat.disableAIFeatures': true,
    'telemetry.telemetryLevel': 'all',
    'salesforcedx-vscode-core.telemetry.enabled': true,
    'salesforcedx-vscode-core.telemetry-tag': WORKSPACE_TELEMETRY_TAG
  }
});

export const workspaceTelemetryTest = baseTest.extend({
  workspaceDir: ({ workspaceDir }, use) => runTest(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bundleDir = path.join(workspaceDir, 'force-app', 'main', 'default', 'aura', 'WorkspaceTelemetry');
    yield* fs.makeDirectory(bundleDir, { recursive: true });
    yield* fs.writeFileString(path.join(bundleDir, 'WorkspaceTelemetry.cmp'), '<aura:component/>');
    (yield* Effect.promise(() => use(workspaceDir)));
   })),
  page: ({ page }, use, testInfo) => runTest(Effect.gen(function* () {
    (yield* Effect.promise(() => waitForVSCodeWorkbench(page)));
    (yield* Effect.promise(() => closeWelcomeTabs(page)));
    (yield* Effect.promise(() => ensureSecondarySideBarHidden(page)));
    (yield* Effect.promise(() => waitForWorkspaceReady(page)));
    const videoName = [testInfo.project.name, ...testInfo.titlePath, 'workspace-telemetry', `retry-${testInfo.retry}`]
      .join('-')
      .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '');
    yield* Effect.acquireUseRelease(Effect.promise(() => startVideoRecording(page, testInfo, videoName)), () => Effect.gen(function* () {
      (yield* Effect.promise(() => use(page)));
    }), stopRecording => Effect.promise(stopRecording));
   }))
});
