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
import { expect, type Page } from '@playwright/test';
import {
  clearAllNotifications,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady,
  verifyCommandExists,
  closeWelcomeTabs,
  executeCommandWithCommandPalette,
  validateNoCriticalErrors,
  startVideoRecording,
  QUICK_INPUT_WIDGET,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  waitForQuickInputFirstOption
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';

test.describe('Aura Templates', () => {
  test.beforeEach(({ page }) =>
    runTest(
      Effect.gen(function* () {
        if (isContainer) {
          test.setTimeout(3 * 60 * 1000);
        }
        setupConsoleMonitoring(page);
        setupNetworkMonitoring(page);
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
    )
  );

  const createAuraTemplate = Effect.fn('test.createAuraTemplate')(function* (
    page: Page,
    command: string,
    name: string,
    expectedFiles: string[]
  ) {
    const testInfo = test.info();
    const videoName = [testInfo.project.name, ...testInfo.titlePath, 'create-template', `retry-${testInfo.retry}`]
      .join('-')
      .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '');
    yield* Effect.acquireUseRelease(
      Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
      () =>
        testStep(
          `Create Aura ${name}`,
          Effect.gen(function* () {
            yield* Effect.promise(() => verifyCommandExists(page, command, 30_000));
            yield* Effect.promise(() => executeCommandWithCommandPalette(page, command));

            const quickInput = page.locator(QUICK_INPUT_WIDGET);
            yield* Effect.promise(() => quickInput.waitFor({ state: 'visible', timeout: 30_000 }));
            yield* Effect.promise(() => page.keyboard.type(name));
            yield* Effect.promise(() => page.keyboard.press('Enter'));

            yield* Effect.promise(() => waitForQuickInputFirstOption(page));
            yield* Effect.promise(() => page.keyboard.press('Enter'));

            yield* Effect.promise(() =>
              page.locator(EDITOR_WITH_URI).first().waitFor({ state: 'visible', timeout: 15_000 })
            );

            for (const file of expectedFiles) {
              const explorerFile = page.locator('[role="treeitem"]').filter({ hasText: new RegExp(`${file}$`, 'i') });
              yield* Effect.promise(() => expect(explorerFile).toBeVisible());
            }
          })
        ),
      stopRecording => Effect.promise(stopRecording)
    );
  });

  test('Create Aura App', ({ page }) =>
    runTest(
      Effect.gen(function* () {
        const name = `AuraApp${yield* Clock.currentTimeMillis}`;
        yield* createAuraTemplate(page, packageNls.lightning_generate_app_text, name, [
          `${name}.app`,
          `${name}.app-meta.xml`,
          `${name}Controller.js`,
          `${name}Helper.js`,
          `${name}Renderer.js`
        ]);
      })
    ));

  test('Create Aura Component', ({ page }) =>
    runTest(
      Effect.gen(function* () {
        const name = `AuraCmp${yield* Clock.currentTimeMillis}`;
        yield* createAuraTemplate(page, packageNls.lightning_generate_aura_component_text, name, [
          `${name}.cmp`,
          `${name}.cmp-meta.xml`,
          `${name}Controller.js`,
          `${name}Helper.js`,
          `${name}Renderer.js`
        ]);
      })
    ));

  test('Create Aura Event', ({ page }) =>
    runTest(
      Effect.gen(function* () {
        const name = `AuraEvent${yield* Clock.currentTimeMillis}`;
        yield* createAuraTemplate(page, packageNls.lightning_generate_event_text, name, [
          `${name}.evt`,
          `${name}.evt-meta.xml`
        ]);
      })
    ));

  test('Create Aura Interface', ({ page }) =>
    runTest(
      Effect.gen(function* () {
        const name = `AuraIntf${yield* Clock.currentTimeMillis}`;
        yield* createAuraTemplate(page, packageNls.lightning_generate_interface_text, name, [
          `${name}.intf`,
          `${name}.intf-meta.xml`
        ]);
      })
    ));

  test.afterEach(({ page }) =>
    runTest(
      Effect.gen(function* () {
        const consoleErrors = setupConsoleMonitoring(page);
        const networkErrors = setupNetworkMonitoring(page);
        yield* Effect.promise(() => validateNoCriticalErrors(test, consoleErrors, networkErrors));
      })
    )
  );
});
