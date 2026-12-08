/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { expect, type Page } from '@playwright/test';
import { STATUS_BAR_ITEM_LABEL, WORKBENCH } from '@salesforce/playwright-vscode-ext';
import { messages } from '../../../src/messages/i18n';

/** Text shown in the Aura language status item when the LSP has finished indexing. */
const AURA_LSP_READY_TEXT = messages.aura_language_server_loaded.replaceAll(/\s*\$\([^)]+\)/g, '').trim();

/**
 * Waits for the Aura Language Server to finish indexing.
 * `auraLspStatusBarItem.ts` registers the status via `createLanguageStatusItem('auraLanguageServerStatus')`,
 * whose ready text comes from `aura_language_server_loaded`. VS Code surfaces
 * `createLanguageStatusItem` as the **Editor Language Status** control (status bar button), not
 * `.statusbar-item-label`. Keep a fallback on the legacy label selector for older layouts (mirrors
 * `lwcUtils.waitForLwcLspReady`).
 */
export const waitForAuraLspReady = Effect.fn('test.waitForAuraLspReady')(function* (page: Page, timeout = 120_000) {
  const editorLanguageStatus = page.locator(WORKBENCH).getByRole('button', { name: new RegExp(AURA_LSP_READY_TEXT) });
  const legacyStatusBarLabel = page.locator(STATUS_BAR_ITEM_LABEL).filter({ hasText: AURA_LSP_READY_TEXT });
  yield* Effect.promise(() =>
    expect(
      editorLanguageStatus.or(legacyStatusBarLabel).first(),
      `Aura LSP should show "${AURA_LSP_READY_TEXT}" when indexing is done`
    ).toBeVisible({ timeout })
  );
});
