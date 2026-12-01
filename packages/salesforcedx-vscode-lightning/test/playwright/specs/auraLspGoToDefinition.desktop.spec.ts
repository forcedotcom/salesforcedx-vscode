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
  goToDefinition,
  goToLineCol,
  openFileByName,
  openFileFromExplorerTree,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  startVideoRecording,
  validateNoCriticalErrors,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady,
  WORKBENCH
} from '@salesforce/playwright-vscode-ext';

import { isContainer, test } from '../fixtures';
import { waitForAuraLspReady } from '../utils/auraLspUtils';
import { QA_COMPONENT, qaDesktopTest } from './auraQaFixtures';

// force-app/main/default/aura/aura1 on desktop (fixtures/desktopFixtures.ts seeds it there); the
// container's bind-mounted fixture project uses the same layout, so the path is shared.
const AURA1_DIR = ['force-app', 'main', 'default', 'aura', 'aura1'];

// The aura1 bundle is pre-seeded onto disk before launch (fixtures/desktopFixtures.ts); the Aura LS
// indexes it on its startup scan. Go to Definition here is WITHIN-file: ref site L8
// `{!v.simpleNewContact}` → def site L3 `<aura:attribute name="simpleNewContact" …/>`.
//
// The Go to Definition command MUST run with `preserveSelection: true`. Without it,
// `openCommandPalette` clicks the workbench center to grab keyboard focus before F1; for this
// 10-line file the editor center is below the last line, so VS Code re-parks the cursor at
// end-of-document and the LSP then receives `onDefinition` at end-of-doc — where there is no
// binding — returning "No definition found" (cursor ends at `Ln 10, Col 18`). The packaged server
// resolves the L8 binding correctly when the request fires at 8:15. `preserveSelection` skips that
// focus-click (and the selection-clearing Escape), keeping the cursor where the test placed it.
test('Aura LSP: go to definition', ({ page }, testInfo) =>
  runTest(
    Effect.gen(function* () {
      if (isContainer) {
        test.setTimeout(3 * 60 * 1000);
      }
      const consoleErrors = setupConsoleMonitoring(page);
      const networkErrors = setupNetworkMonitoring(page);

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

      const videoName = [testInfo.project.name, ...testInfo.titlePath, 'go-to-definition', `retry-${testInfo.retry}`]
        .join('-')
        .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
        .replaceAll(/^-+|-+$/g, '');
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
        () =>
          Effect.gen(function* () {
            const positionItem = page.locator(WORKBENCH).getByRole('button', { name: /Ln \d+, Col \d+/ });

            yield* testStep(
              'position cursor on the simpleNewContact reference (L8)',
              Effect.gen(function* () {
                // Place the cursor inside `simpleNewContact` on the ref line (8:15). Click the editor first so
                // it owns focus before the command-palette cursor placement (mirrors lwcLspGoToDefinitionHtml
                // precedent); without focus, the subsequent Go to Definition runs against a stale/unfocused
                // editor and resolves nothing.
                yield* Effect.promise(() => page.locator(`${EDITOR_WITH_URI}[data-uri$="aura1.cmp"]`).first().click());
                yield* Effect.promise(() => goToLineCol(page, 8, 15));
                yield* Effect.promise(() => expect(positionItem).toContainText(/Ln 8, Col 15/, { timeout: 10_000 }));
              })
            );

            yield* testStep(
              'Go to Definition lands on the attribute definition (L3)',
              Effect.gen(function* () {
                // Within-file nav (no new tab), so no Ctrl+Click (apex used Ctrl+Click only for its
                // cross-file nav). LSP readiness already synced by `waitForAuraLspReady`. Use the command
                // palette (lwcLspGoToDefinitionHtml precedent)
                // rather than F12, which is more host/environment-sensitive (can be intercepted as a global
                // shortcut). `preserveSelection` keeps the 8:15 cursor placed above — otherwise the palette's
                // workbench focus-click re-parks the cursor at end-of-document (below the last line of this
                // 10-line file) and Go to Definition resolves nothing.
                yield* Effect.promise(() => goToDefinition(page, { preserveSelection: true }));

                // PRIMARY: the VS Code status-bar selection item reports the cursor position. The Aura LS
                // resolves the def to the `simpleNewContact` name-attribute value range on L3
                // (`getAuraBindingTemplateDeclaration`); Go to Definition selects that range and places the
                // cursor at its END. Local run 2026-06-12 (test:desktop, VS Code 1.124.2): status bar read
                // exactly `Ln 3, Col 27`, so the assertion is locked to the exact value.
                yield* Effect.promise(() => expect(positionItem).toContainText(/Ln 3, Col 27/, { timeout: 15_000 }));

                // SECONDARY (defense): aura1.cmp is still the active tab — confirms within-file nav (no spurious
                // new tab / peek editor).
                const auraTab = page.getByRole('tab', { name: /aura1\.cmp/ }).first();
                yield* Effect.promise(() =>
                  expect(auraTab).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 })
                );
              })
            );

            yield* Effect.promise(() => validateNoCriticalErrors(test, consoleErrors, networkErrors));
          }),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  ));

qaDesktopTest('Aura component tags and implemented interfaces open their source files', ({ page }, testInfo) =>
  runTest(
    Effect.gen(function* () {
      yield* Effect.promise(() => waitForVSCodeWorkbench(page));
      yield* Effect.promise(() => closeWelcomeTabs(page));
      yield* Effect.promise(() => ensureSecondarySideBarHidden(page));
      yield* Effect.promise(() => waitForWorkspaceReady(page));
      yield* Effect.promise(() => openFileByName(page, 'QaUi.cmp'));
      yield* waitForAuraLspReady(page);
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo)),
        () =>
          Effect.forEach(
            [
              { name: 'component tag', token: '<c:aura1', target: 'aura1.cmp' },
              { name: 'implemented interface', token: 'c:QaContract', target: 'QaContract.intf' }
            ],
            ({ name, token, target }) =>
              testStep(
                `Go to Definition opens the ${name} source`,
                Effect.gen(function* () {
                  yield* Effect.promise(() => openFileByName(page, 'QaUi.cmp'));
                  const beforeToken = QA_COMPONENT.slice(0, QA_COMPONENT.indexOf(token) + token.length - 1).split('\n');
                  yield* Effect.promise(() => page.locator(`${EDITOR_WITH_URI}[data-uri$="QaUi.cmp"]`).first().click());
                  yield* Effect.promise(() => goToLineCol(page, beforeToken.length, beforeToken.at(-1)!.length + 1));
                  yield* Effect.promise(() => goToDefinition(page, { preserveSelection: true }));
                  yield* Effect.promise(() =>
                    expect(
                      page.getByRole('tab', { name: new RegExp(`^${target.replaceAll('.', '\\.')}(?:, preview)?$`) })
                    ).toHaveAttribute('aria-selected', 'true')
                  );
                  yield* Effect.promise(() =>
                    expect(page.locator(`${EDITOR_WITH_URI}[data-uri$="${target}"]`).first()).toBeVisible()
                  );
                  yield* Effect.promise(() =>
                    expect(page.locator(WORKBENCH).getByRole('button', { name: /Ln \d+, Col \d+/ })).toContainText(
                      /Ln 1, Col/
                    )
                  );
                })
              )
          ),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  )
);
