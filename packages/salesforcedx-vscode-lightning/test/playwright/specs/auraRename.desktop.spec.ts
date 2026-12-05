/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { testStep } from '../utils/testStep';
import * as Clock from 'effect/Clock';

import { runTest } from '../../runTest';
import * as Effect from 'effect/Effect';
import { isContainer, test } from '../fixtures';
import { expect } from '@playwright/test';
import {
  activeQuickInputTextField,
  activeQuickInputWidget,
  clearAllNotifications,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady,
  closeWelcomeTabs,
  executeCommandWithCommandPalette,
  executeEditorContextMenuCommand,
  executeExplorerContextMenuCommand,
  validateNoCriticalErrors,
  startVideoRecording,
  QUICK_INPUT_WIDGET,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  waitForQuickInputFirstOption
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';

test.describe('Aura Rename', () => {
  test('renames an existing Aura component bundle via explorer context menu', ({ page }, testInfo) =>
    runTest(
      Effect.gen(function* () {
        if (isContainer) {
          test.setTimeout(3 * 60 * 1000);
        }
        const consoleErrors = setupConsoleMonitoring(page);
        const networkErrors = setupNetworkMonitoring(page);
        const oldName = `RenameAuraOld${yield* Clock.currentTimeMillis}`;
        const newName = `RenameAuraNew${yield* Clock.currentTimeMillis}`;

        yield* testStep(
          'setup',
          Effect.gen(function* () {
            // No-op once ready (container's fixture already awaited it); the real wait on desktop.
            yield* Effect.promise(() => waitForVSCodeWorkbench(page));
            yield* Effect.promise(() => closeWelcomeTabs(page));
            yield* Effect.promise(() => ensureSecondarySideBarHidden(page));
            if (isContainer) {
              // First container boot stacks telemetry/what's-new toasts that can cover the editor.
              yield* Effect.promise(() => clearAllNotifications(page));
            } else {
              yield* Effect.promise(() => waitForWorkspaceReady(page));
            }
          })
        );

        yield* testStep(
          'seed bundle via SFDX: Create Aura Component',
          Effect.gen(function* () {
            yield* Effect.promise(() =>
              executeCommandWithCommandPalette(page, packageNls.lightning_generate_aura_component_text)
            );
            const quickInput = page.locator(QUICK_INPUT_WIDGET);
            yield* Effect.promise(() => quickInput.waitFor({ state: 'visible', timeout: 30_000 }));
            yield* Effect.promise(() => page.keyboard.type(oldName));
            yield* Effect.promise(() => page.keyboard.press('Enter'));
            yield* Effect.promise(() => waitForQuickInputFirstOption(page));
            yield* Effect.promise(() => page.keyboard.press('Enter'));
            yield* Effect.promise(() =>
              page.locator(EDITOR_WITH_URI).first().waitFor({ state: 'visible', timeout: 15_000 })
            );
          })
        );

        const videoName = [testInfo.project.name, ...testInfo.titlePath, 'rename-bundle', `retry-${testInfo.retry}`]
          .join('-')
          .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
          .replaceAll(/^-+|-+$/g, '');
        yield* Effect.acquireUseRelease(
          Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
          () =>
            Effect.gen(function* () {
              yield* testStep(
                'rename via explorer context menu',
                Effect.gen(function* () {
                  yield* Effect.promise(() =>
                    executeExplorerContextMenuCommand(
                      page,
                      new RegExp(`^${oldName}$`),
                      packageNls.rename_lightning_component_text
                    )
                  );
                  yield* Effect.promise(() =>
                    activeQuickInputWidget(page).waitFor({ state: 'attached', timeout: 10_000 })
                  );
                  // Input box is pre-filled with the old name; fill atomically to avoid select-all/type focus race
                  // eslint-disable-next-line playwright/no-force-option -- atomic fill avoids the select-all/type focus race
                  yield* Effect.promise(() => activeQuickInputTextField(page).fill(newName, { force: true }));
                  yield* Effect.promise(() => page.keyboard.press('Enter'));
                })
              );

              yield* testStep(
                'verify rename',
                Effect.gen(function* () {
                  const newFolder = page
                    .locator('[role="treeitem"]')
                    .filter({ hasText: new RegExp(`^${newName}$`, 'i') })
                    .first();
                  // Debounced file watcher lags the tree refresh; poll until the renamed folder appears.
                  yield* Effect.promise(() =>
                    expect(() => runTest(Effect.promise(() => expect(newFolder).toBeVisible()))).toPass({
                      timeout: 20_000
                    })
                  );

                  const oldFolder = page
                    .locator('[role="treeitem"]')
                    .filter({ hasText: new RegExp(`^${oldName}$`, 'i') });
                  // Same debounced watcher lag can delay the old-name treeitem disappearing.
                  yield* Effect.promise(() => expect(oldFolder).toHaveCount(0, { timeout: 20_000 }));
                })
              );

              // Follow-up: rename again via editor context menu. The renamed bundle's main file is in the active editor.
              const finalName = `RenameAuraFinal${yield* Clock.currentTimeMillis}`;
              yield* testStep(
                'rename again via editor context menu',
                Effect.gen(function* () {
                  yield* Effect.promise(() =>
                    executeEditorContextMenuCommand(page, packageNls.rename_lightning_component_text, `${newName}.cmp`)
                  );
                  yield* Effect.promise(() =>
                    activeQuickInputWidget(page).waitFor({ state: 'attached', timeout: 10_000 })
                  );
                  // Input box is pre-filled with the old name; fill atomically to avoid select-all/type focus race
                  // eslint-disable-next-line playwright/no-force-option -- atomic fill avoids the select-all/type focus race
                  yield* Effect.promise(() => activeQuickInputTextField(page).fill(finalName, { force: true }));
                  yield* Effect.promise(() => page.keyboard.press('Enter'));
                })
              );

              yield* testStep(
                'verify second rename',
                Effect.gen(function* () {
                  const finalFolder = page
                    .locator('[role="treeitem"]')
                    .filter({ hasText: new RegExp(`^${finalName}$`, 'i') })
                    .first();
                  // Debounced file watcher lags the tree refresh; poll until the renamed folder appears.
                  yield* Effect.promise(() =>
                    expect(() => runTest(Effect.promise(() => expect(finalFolder).toBeVisible()))).toPass({
                      timeout: 20_000
                    })
                  );
                })
              );

              yield* Effect.promise(() => validateNoCriticalErrors(test, consoleErrors, networkErrors));
            }),
          stopRecording => Effect.promise(stopRecording)
        );
      })
    ));
});
