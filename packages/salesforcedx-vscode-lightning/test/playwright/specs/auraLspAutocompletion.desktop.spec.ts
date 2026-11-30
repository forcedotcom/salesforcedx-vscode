/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { testStep } from '../utils/testStep';

import { runTest } from '../../runTest';
import * as Effect from 'effect/Effect';
import { expect } from '@playwright/test';
import {
  clearAllNotifications,
  closeWelcomeTabs,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  goToLineCol,
  openFileByName,
  openFileFromExplorerTree,
  saveFile,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  startVideoRecording,
  validateNoCriticalErrors,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady
} from '@salesforce/playwright-vscode-ext';

import { isContainer, test } from '../fixtures';
import { waitForAuraLspReady } from '../utils/auraLspUtils';

// force-app/main/default/aura/aura1 on desktop (fixtures/desktopFixtures.ts seeds it there); the
// container's bind-mounted fixture project uses the same layout, so the path is shared.
const AURA1_DIR = ['force-app', 'main', 'default', 'aura', 'aura1'];

// Specs are independent (separate VS Code session per spec on desktop; the container reuses one
// shared, persistent workbench), so the Aura LS re-indexes the pre-seeded aura1 bundle here. Types
// `<aura:appl` at L2 C1 (the blank tab line in the seeded `aura1.cmp`), selects the
// `aura:application` completion, and asserts it was inserted.
test('Aura LSP: autocompletion', ({ page }, testInfo) =>
  runTest(
    Effect.gen(function* () {
      if (isContainer) {
        test.setTimeout(3 * 60 * 1000);
      }
      const consoleErrors = setupConsoleMonitoring(page);
      const networkErrors = setupNetworkMonitoring(page);

      // Scope to the suggest widget so other monaco lists (file picker, quick open) can't match
      // (lwcLspAutocompletion precedent). `.show-file-icons` further filters the completion rows.
      const completionRows = page.locator('.editor-widget.suggest-widget .monaco-list-row.show-file-icons');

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
        'open aura1.cmp and wait for indexing complete',
        Effect.gen(function* () {
          if (isContainer) {
            yield* Effect.promise(() => openFileFromExplorerTree(page, 'aura1.cmp', AURA1_DIR));
          } else {
            yield* Effect.promise(() => openFileByName(page, 'aura1.cmp'));
          }
          yield* waitForAuraLspReady(page);
        })
      );

      const videoName = [testInfo.project.name, ...testInfo.titlePath, 'autocompletion', `retry-${testInfo.retry}`]
        .join('-')
        .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
        .replaceAll(/^-+|-+$/g, '');
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
        () =>
          Effect.gen(function* () {
            yield* testStep(
              'type <aura:appl and select the aura:application completion',
              Effect.gen(function* () {
                // L2 is the blank tab line per the seeded layout (fixtures/desktopFixtures.ts) — load-bearing
                // typing target.
                yield* Effect.promise(() => goToLineCol(page, 2, 1));
                yield* Effect.promise(() => page.keyboard.type('<aura:appl'));

                const firstRow = completionRows.first();
                yield* Effect.promise(() => expect(firstRow).toBeVisible({ timeout: 30_000 }));
                yield* Effect.promise(() =>
                  expect(firstRow).toHaveAttribute('aria-label', /aura:application/, { timeout: 30_000 })
                );
                yield* Effect.promise(() => firstRow.click());

                // Close the tag and save.
                yield* Effect.promise(() => page.keyboard.type('>'));
                yield* Effect.promise(() => saveFile(page));
              })
            );

            yield* testStep(
              'verify aura:application was inserted on L2',
              Effect.gen(function* () {
                const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="aura1.cmp"]`).first();
                const lineTwo = editor.locator('.view-line').nth(1);
                yield* Effect.promise(() => expect(lineTwo).toContainText('aura:application', { timeout: 15_000 }));
              })
            );

            yield* Effect.promise(() => validateNoCriticalErrors(test, consoleErrors, networkErrors));
          }),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  ));
