/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import {
  closeWelcomeTabs,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  goToDefinition,
  goToLineCol,
  openFileByName,
  startVideoRecording,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady,
  WORKBENCH
} from '@salesforce/playwright-vscode-ext';
import { runTest } from '../../runTest';
import { waitForAuraLspReady } from '../utils/auraLspUtils';
import { testStep } from '../utils/testStep';
import { QA_CONTROLLER, QA_HELPER, qaDesktopTest as test } from './auraQaFixtures';

test('Aura JavaScript helper hover is typed and Go to Definition opens the helper method', ({ page }, testInfo) =>
  runTest(
    Effect.gen(function* () {
      yield* Effect.promise(() => waitForVSCodeWorkbench(page));
      yield* Effect.promise(() => closeWelcomeTabs(page));
      yield* Effect.promise(() => ensureSecondarySideBarHidden(page));
      yield* Effect.promise(() => waitForWorkspaceReady(page));
      yield* Effect.promise(() => openFileByName(page, 'QaUi.cmp'));
      yield* waitForAuraLspReady(page);
      yield* Effect.promise(() => openFileByName(page, 'QaUiController.js'));
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo)),
        () =>
          Effect.gen(function* () {
            const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="QaUiController.js"]`).first();
            yield* testStep(
              'Helper method hover includes its string return type and documentation, not any',
              Effect.gen(function* () {
                // Hover the rendered source token rather than invoking a test-only command/provider.
                const hover = page.locator('.monaco-hover').filter({ hasText: 'Save the component identifier.' });
                yield* Effect.gen(function* () {
                  yield* Effect.tryPromise(() => page.keyboard.press('Escape'));
                  yield* Effect.tryPromise(() => editor.hover({ position: { x: 10, y: 10 } }));
                  yield* Effect.tryPromise(() =>
                    editor
                      .locator('.view-line')
                      .filter({ hasText: 'helper.save(component)' })
                      .getByText('save', { exact: true })
                      .hover()
                  );
                  yield* Effect.tryPromise(() => expect(hover).toBeVisible({ timeout: 3000 }));
                }).pipe(Effect.retry(Schedule.recurs(15).pipe(Schedule.addDelay(() => Effect.succeed('500 millis')))));
                yield* Effect.promise(() => expect(hover).toContainText(/string/));
                yield* Effect.promise(() => expect(hover).not.toContainText(/\bany\b/));
              })
            );
            yield* testStep(
              'Go to Definition selects save in QaUiHelper.js',
              Effect.gen(function* () {
                yield* Effect.promise(() => page.keyboard.press('Escape'));
                yield* Effect.promise(() => editor.click());
                const callLine = QA_CONTROLLER.split('\n').findIndex(line => line.includes('helper.save')) + 1;
                const callColumn = QA_CONTROLLER.split('\n')[callLine - 1].indexOf('save') + 2;
                yield* Effect.promise(() => goToLineCol(page, callLine, callColumn));
                yield* Effect.promise(() => goToDefinition(page, { preserveSelection: true }));
                yield* Effect.promise(() =>
                  expect(page.getByRole('tab', { name: /^QaUiHelper\.js(?:, preview)?$/ })).toHaveAttribute(
                    'aria-selected',
                    'true'
                  )
                );
                const helperLine = QA_HELPER.split('\n').findIndex(line => line.includes('save:')) + 1;
                const helperColumn = QA_HELPER.split('\n')[helperLine - 1].indexOf('save') + 1;
                yield* Effect.promise(() =>
                  expect(page.locator(WORKBENCH).getByRole('button', { name: /Ln \d+, Col \d+/ })).toContainText(
                    `Ln ${helperLine}, Col ${helperColumn}`
                  )
                );
              })
            );
          }),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  ));
