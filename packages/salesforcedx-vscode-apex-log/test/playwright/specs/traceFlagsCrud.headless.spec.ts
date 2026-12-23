/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Locator, type Page } from '@playwright/test';
import {
  APEX_TRACE_FLAG_STATUS_BAR,
  closeAllEditors,
  closeSettingsTab,
  closeWelcomeTabs,
  CODELENS_ITEM,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  find,
  isDesktop,
  QUICK_INPUT_WIDGET,
  removeAllDebugLevels,
  selectQuickInputOption,
  setupConsoleMonitoring,
  setupMinimalOrgAndAuth,
  setupNetworkMonitoring,
  validateNoCriticalErrors,
  verifyCommandExists
} from '@salesforce/playwright-vscode-ext';

import { messages } from '../../../src/messages/i18n';
import packageNls from '../../../package.nls.json';
import { isContainer, test } from '../fixtures';
import { waitForTraceFlagStatusBar } from '../helpers';

const isWeb = !isContainer && !isDesktop();
const tracedDisplayName = [
  'Trace fixture [command](command:example.noop)',
  '[link](https://example.invalid)',
  'https://example.invalid',
  '![image](https://example.invalid)',
  '<i>HTML</i>\n\n---\n\nEnd'
].join(' ');

const mockTracedDisplayName = (page: Page) =>
  page.context().route(
    url =>
      url.pathname.endsWith('/query') &&
      /^SELECT Id, Name FROM User WHERE Id IN \(/.test(url.searchParams.get('q') ?? ''),
    async route => {
      const query = new URL(route.request().url()).searchParams.get('q') ?? '';
      const records = Array.from(query.matchAll(/'(005\w+)'/g), ([, Id]) => ({ Id, Name: tracedDisplayName }));
      await route.fulfill({ json: { totalSize: records.length, done: true, records } });
    }
  );

const expectLiteralTraceName = async (tooltip: Locator) => {
  const traceRow = tooltip.getByRole('listitem').filter({ hasText: 'Trace fixture' });
  await expect(traceRow).toBeVisible();
  await expect(traceRow).toHaveText(`${tracedDisplayName} ${messages.trace_flag_tooltip_stop}`, { useInnerText: true });
  await expect(traceRow.locator('a')).toHaveText([messages.trace_flag_tooltip_stop]);
  await expect(tooltip.locator('img, i')).toHaveCount(0);
  // One separator before the Users section and one before the details link.
  await expect(tooltip.locator('hr')).toHaveCount(2);
};

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000);
  await test.step('setup org context', async () => {
    // Only the web extension host sends queries through the browser.
    if (isWeb) {
      await mockTracedDisplayName(page);
    }
    if (isContainer) {
      await closeWelcomeTabs(page);
    } else {
      await setupMinimalOrgAndAuth(page);
    }
    await closeSettingsTab(page);
    await ensureSecondarySideBarHidden(page);
  });

  await test.step('remove all debug levels so ReplayDebuggerLevels is auto-created', async () => {
    await removeAllDebugLevels(page);
  });

  await test.step('cleanup stale trace flags from prior runs', async () => {
    await verifyCommandExists(page, packageNls['apexLog.command.traceFlagsOpen'], 30_000);
    const removeLink = page
      .locator(CODELENS_ITEM)
      .filter({ hasText: /^Remove$/ })
      .first();
    await expect(async () => {
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsOpen']);
      await expect(page.locator('.tab').filter({ hasText: /traceFlags\.json/ })).toBeVisible({ timeout: 10_000 });
      if (await removeLink.isVisible({ timeout: 5000 }).catch(() => false)) {
        await removeLink.click();
      }
      await expect(removeLink).not.toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 60_000 });
  });
});

/** Open find dialog via command palette, search for query, assert positive match count, close. */
const findInEditor = async (page: Page, query: string): Promise<void> => {
  const editor = page.locator(EDITOR_WITH_URI).first();
  await editor.click();
  await find(page);
  const findInput = page.getByRole('textbox', { name: 'Find' });
  await expect(findInput).toBeVisible({ timeout: 10_000 });
  await findInput.fill(query);
  const findDialog = page.getByRole('dialog', { name: /Find/ });
  await expect(findDialog.getByText(/(\d+|\?) of \d+/).filter({ hasNotText: /No results/ })).toBeVisible({
    timeout: 10_000
  });
  await page.keyboard.press('Escape');
};

/** Re-open trace flags doc and verify it contains `query` via the find dialog, retrying until the content provider refreshes. */
const openTraceFlagsAndExpectContent = async (page: Page, query: string): Promise<void> => {
  await expect(async () => {
    await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsOpen']);
    await expect(page.locator('.tab').filter({ hasText: /traceFlags\.json/ })).toBeVisible({ timeout: 10_000 });
    await findInEditor(page, query);
  }).toPass({ timeout: 30_000 });
};

// Self-clean the org-global trace flag and debug level this spec creates, even if a step failed.
// Matters most for container's one shared, persistent workbench, but harmless everywhere else.
test.afterEach(async ({ page }) => {
  await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsDeleteForCurrentUser']).catch(
    () => {}
  );
  await removeAllDebugLevels(page).catch(() => {});
});

test('Trace Flags CRUD: open, create/delete current user trace flag, create/edit/delete debug level', async ({
  page,
  recordFlow
}) => {
  test.setTimeout(240_000);
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const debugLevelMasterLabel = `TraceCrud${Date.now()}`;
  const debugLevelDeveloperName = debugLevelMasterLabel.slice(0, 40);
  const statusBar = page.locator(APEX_TRACE_FLAG_STATUS_BAR);
  const tooltip = page.locator('.monaco-hover');

  await recordFlow('trace-flags-crud', async () => {
    await test.step('open trace flags and verify virtual document JSON content', async () => {
      await closeAllEditors(page);
      await statusBar.hover();
      await tooltip.getByRole('link', { name: messages.trace_flag_tooltip_full_details, exact: true }).click();
      await expect(page.locator('.tab').filter({ hasText: /traceFlags\.json/ })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('"traceFlags": {').first()).toBeVisible({ timeout: 30_000 });
    });

    await test.step('create trace flag for current user and verify status bar + code lens', async () => {
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsCreateForCurrentUser']);
      await expect(statusBar.filter({ hasText: /Tracing until/ })).toBeVisible({
        timeout: 60_000
      });
      if (isWeb) {
        await statusBar.hover();
        await expectLiteralTraceName(tooltip);
      }

      await openTraceFlagsAndExpectContent(page, '"DEVELOPER_LOG"');
      await expect(
        page
          .locator(CODELENS_ITEM)
          .filter({ hasText: /^Remove$/ })
          .first()
      ).toBeVisible({
        timeout: 30_000
      });
    });

    await test.step('create debug level and verify it appears in virtual document', async () => {
      await executeCommandWithCommandPalette(page, packageNls['apexLog.command.traceFlagsCreateLogLevel']);

      const quickInput = page.locator(QUICK_INPUT_WIDGET);
      await expect(quickInput).toContainText('Master label (display name)');
      await page.keyboard.type(debugLevelMasterLabel);
      await page.keyboard.press('Enter');

      await expect(quickInput).toContainText('Developer name (API name)');
      await quickInput.locator('input.input').fill(debugLevelDeveloperName);
      await page.keyboard.press('Enter');

      // Match by accessible name (substring) rather than exact full-row text: a QuickPick option row
      // can carry a trailing keybinding badge that would break an exact-text match.
      await selectQuickInputOption(page, messages.trace_flag_create_log_level_use_defaults_yes, {
        optionVisibleTimeout: 10_000
      });

      // The debug level lands in the virtual doc under its master label...
      await openTraceFlagsAndExpectContent(page, debugLevelMasterLabel);
      // ...and carries the preset's Apex=DEBUG level, proving the named "Yes" preset (not some other
      // pick) actually took effect. ReplayDebuggerLevels uses FINEST, so this is the created level.
      await openTraceFlagsAndExpectContent(page, '"apexCode": "DEBUG"');
    });

    await test.step('cleanup: delete current-user trace flag', async () => {
      await statusBar.hover();
      await tooltip.getByRole('link', { name: messages.trace_flag_tooltip_stop, exact: true }).click();
      await waitForTraceFlagStatusBar(page, /No Tracing/);
      await openTraceFlagsAndExpectContent(page, '"DEVELOPER_LOG": []');
      // The status bar updates before VS Code replaces the virtual document's old CodeLens commands.
      await expect(page.getByRole('button', { name: messages.trace_flag_codelens_create, exact: true })).toBeVisible({
        timeout: 30_000
      });
    });

    await test.step('edit an existing debug level without an active trace flag and verify refreshed JSON', async () => {
      await findInEditor(page, debugLevelMasterLabel);
      // Reveal the record's CodeLens below the sticky JSON object header.
      await page.locator(EDITOR_WITH_URI).first().hover();
      await page.mouse.wheel(0, -200);
      await page
        .locator(CODELENS_ITEM)
        .filter({ hasText: /^Edit Levels…$/ })
        .and(
          page.getByTitle(`${debugLevelDeveloperName} — changes affect every trace flag using this DebugLevel`, {
            exact: true
          })
        )
        .click();
      const quickInput = page.locator(QUICK_INPUT_WIDGET);
      await expect(quickInput).toContainText('changes affect every trace flag using this DebugLevel');
      await expect(quickInput).toContainText(debugLevelDeveloperName);
      await quickInput.getByRole('option', { name: /^Database\b/ }).click();
      await expect(quickInput).toContainText('(current)');
      await quickInput.getByRole('option', { name: 'ERROR', exact: true }).click();
      await expect(async () => {
        await findInEditor(page, debugLevelMasterLabel);
        const visibleJson = (await page.locator(EDITOR_WITH_URI).first().locator('.view-line').allTextContents())
          .join('\n')
          .replaceAll('\u00a0', ' ');
        expect(visibleJson, 'Created DebugLevel has Database=ERROR in refreshed JSON').toMatch(
          new RegExp(`"masterLabel": "${debugLevelMasterLabel}",[^}]*"database": "ERROR"`)
        );
      }).toPass({ timeout: 30_000 });
    });
  });

  await validateNoCriticalErrors(test, consoleErrors, networkErrors);
});
