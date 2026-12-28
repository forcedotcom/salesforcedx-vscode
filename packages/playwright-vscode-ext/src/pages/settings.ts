/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { OrgAuthResult } from '../orgs/types';
import { type Locator, type Page, expect } from '@playwright/test';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { Jsonc } from 'effect/encoding';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import {
  ACCESS_TOKEN_KEY,
  API_VERSION_KEY,
  CODE_BUILDER_WEB_SECTION,
  INSTANCE_URL_KEY,
  SESSION_CONTEXT_KEY
} from '../constants';
import { getEnvironmentVariable } from '../utils/environment';
import { focusMonacoInput } from '../utils/focusMonacoInput';
import {
  waitForVSCodeWorkbench,
  closeWelcomeTabs,
  closeSettingsTab,
  waitForWorkspaceReady,
  isMacDesktop,
  isDesktop
} from '../utils/helpers';
import { WORKBENCH, SETTINGS_SEARCH_INPUT, EDITOR_WITH_URI, QUICK_INPUT_WIDGET } from '../utils/locators';
import { executeCommandWithCommandPalette } from './commands';

const settingsLocator = (page: Page): Locator => page.locator(SETTINGS_SEARCH_INPUT.join(','));
type SettingsScope = 'User' | 'Workspace';

const decodeSettings = Schema.decodeUnknownResult(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)));

class InvalidSettingsJsonError extends Schema.TaggedError<InvalidSettingsJsonError>()('InvalidSettingsJsonError', {
  message: Schema.String,
  cause: Schema.Unknown
}) {}

export const parseSettingsJson = (document: string): Record<string, unknown> =>
  Jsonc.parse(document, { allowTrailingComma: true }).pipe(
    Result.flatMap(decodeSettings),
    Result.getOrThrowWith(
      cause => new InvalidSettingsJsonError({ message: `Invalid settings.json: ${cause.message}`, cause })
    )
  );

export const openSettingsUI = async (page: Page, scope: SettingsScope = 'Workspace'): Promise<void> => {
  await closeWelcomeTabs(page);
  await page.locator(WORKBENCH).click({ timeout: 60_000 });
  // Use keyboard shortcut instead of command palette (more reliable)
  // Mac desktop uses Meta (Command), all others use Control
  const shortcut = isMacDesktop() ? 'Meta+,' : 'Control+,';
  await page.keyboard.press(shortcut);
  await settingsLocator(page).first().waitFor({ timeout: 3000 });
  // Exact match avoids matching editor tabs for files whose names contain the scope.
  const settingsTab = page.getByRole('tab', { name: scope, exact: true });
  await expect(async () => {
    if ((await settingsTab.getAttribute('aria-selected', { timeout: 1000 })) !== 'true') {
      await settingsTab.click({ timeout: 1000 });
    }
    await expect(settingsTab).toHaveAttribute('aria-selected', 'true', { timeout: 500 });
  }).toPass({ timeout: 5000 });
};

/** used for web, where auth fields need to be set to simulate what we'll receive from Core iframe.
 * Is a noop on desktop
 * */
export const upsertScratchOrgAuthFieldsToSettings = async (
  page: Page,
  authFields: OrgAuthResult,
  waitForProject: () => Promise<void> = () => waitForWorkspaceReady(page)
): Promise<void> => {
  // Desktop uses real CLI auth files, so just wait for workbench (no navigation, no settings)
  if (isDesktop()) {
    // Page is already loaded by Electron fixture, just wait for project if callback provided
    if (waitForProject) {
      await waitForProject();
    }
    return;
  }

  // Web: navigate and manually set auth fields in settings
  await waitForVSCodeWorkbench(page);
  if (waitForProject) {
    await waitForProject();
  }
  const sessionContextId = `${CODE_BUILDER_WEB_SECTION}.${SESSION_CONTEXT_KEY}`;
  const scalarSettings = {
    [`${CODE_BUILDER_WEB_SECTION}.${INSTANCE_URL_KEY}`]: authFields.instanceUrl,
    [`${CODE_BUILDER_WEB_SECTION}.${ACCESS_TOKEN_KEY}`]: authFields.accessToken,
    [`${CODE_BUILDER_WEB_SECTION}.${API_VERSION_KEY}`]: authFields.instanceApiVersion ?? '64.0'
  };
  await upsertSettings(page, { [sessionContextId]: authFields.sessionContext }, 'User');
  // Remove Workspace overrides before the scalar writes trigger the auth watcher.
  await resetWorkspaceSettings(page, [sessionContextId, ...Object.keys(scalarSettings)]);
  await upsertSettings(page, scalarSettings, 'User');
};

const performSearch =
  (page: Page) =>
  async (query: string): Promise<void> => {
    const searchMonaco = settingsLocator(page).first();
    // Monaco's native EditContext leaves the textarea empty; the rendered line contains the query in both input modes.
    const searchText = searchMonaco.locator('.view-line');
    // Triple-click selects the whole search line without a platform-specific shortcut.
    await searchMonaco.click({ clickCount: 3, timeout: 3000 });
    await focusMonacoInput(searchMonaco);
    await page.keyboard.press('Backspace');
    await expect(searchText).toHaveText('', { timeout: 2000 });
    if (query) {
      await page.keyboard.insertText(query);
      await expect(searchText).toHaveText(query, { timeout: 2000 });
    }
  };

const settingRow = (page: Page, id: string): Locator => {
  // VS Code 1.113+ replaces all dots in the data-id; older versions replace only the first.
  const allDotsId = `searchResultModel_${id.replaceAll('.', '_')}`;
  const firstDotId = `searchResultModel_${id.replace('.', '_')}`;
  // The active search result is last when VS Code keeps duplicate rows mounted.
  return page.locator(`[data-id="${allDotsId}"], [data-id="${firstDotId}"]`).last();
};

const resetWorkspaceSettings = async (page: Page, ids: string[]): Promise<void> => {
  await openSettingsUI(page, 'Workspace');
  for (const id of ids) {
    await performSearch(page)(id);
    const row = settingRow(page, id);
    await row.waitFor({ state: 'visible', timeout: 30_000 });
    if (await row.and(page.locator('.is-configured')).isVisible()) {
      await row.getByRole('button', { name: /^More Actions/ }).click();
      await page.getByRole('menuitem', { name: 'Reset Setting', exact: true }).click();
      await expect(row).not.toHaveClass(/\bis-configured\b/, { timeout: 10_000 });
    }
  }
  await closeSettingsTab(page);
};

/** Upsert scalar settings in the selected Settings UI scope.
 * For checkbox settings, pass "true" or "false" as the value.
 * Object settings are written to User Settings (JSON) without replacing other settings.
 */
export const upsertSettings = async (
  page: Page,
  settings: Record<string, string | Record<string, unknown>>,
  scope: SettingsScope = 'Workspace'
): Promise<void> => {
  const objectSettings = Object.entries(settings).filter(([, value]) => typeof value === 'object');
  if (objectSettings.length > 0) {
    await closeWelcomeTabs(page);
    await executeCommandWithCommandPalette(page, 'Preferences: Open User Settings (JSON)');
    await page.locator(QUICK_INPUT_WIDGET).waitFor({ state: 'hidden' });
    const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="settings.json"]`).last();
    await editor.waitFor({ state: 'visible', timeout: 10_000 });
    await focusMonacoInput(editor);
    const document = (await editor.locator('.view-line').allTextContents()).join('\n').replaceAll('\u00a0', ' ');
    const updatedSettings = parseSettingsJson(document);
    for (const [settingId, value] of objectSettings) {
      const settingPath = settingId.split('.');
      const key = settingPath.pop();
      if (!key) throw new Error(`Invalid setting ID: ${settingId}`);
      let section = updatedSettings;
      for (const sectionName of settingPath) {
        const currentSection = section[sectionName];
        if (
          currentSection !== undefined &&
          (typeof currentSection !== 'object' || currentSection === null || Array.isArray(currentSection))
        ) {
          throw new Error(`Cannot update ${settingId}: ${sectionName} is not a settings section.`);
        }
        section[sectionName] = (currentSection ?? {}) as Record<string, unknown>;
        section = section[sectionName] as Record<string, unknown>;
      }
      section[key] = value;
    }
    // Monaco auto-indents each newline produced through keyboard.insertText, corrupting pretty-printed JSON.
    // A one-line document avoids editor indentation rewriting the supplied settings text.
    const replacement = JSON.stringify(updatedSettings);
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await expect(editor.locator('.view-line')).toHaveText('', { timeout: 5000 });
    await page.keyboard.insertText(replacement);
    await expect(async () => {
      const editedDocument = (await editor.locator('.view-line').allTextContents())
        .join('\n')
        .replaceAll('\u00a0', ' ');
      expect(editedDocument).toBe(replacement);
    }).toPass({ timeout: 5000 });
    await page.keyboard.press('Control+S');
    await page.waitForTimeout(500);
    const saveError = page.getByText(/Unable to write into .*settings/i);
    if (await saveError.isVisible().catch(() => false)) {
      throw new Error('VS Code rejected the user settings JSON update.');
    }
    await page.keyboard.press('Control+W');
    await executeCommandWithCommandPalette(page, 'Preferences: Open User Settings (JSON)');
    await page.locator(QUICK_INPUT_WIDGET).waitFor({ state: 'hidden' });
    const savedEditor = page.locator(`${EDITOR_WITH_URI}[data-uri$="settings.json"]`).last();
    await savedEditor.waitFor({ state: 'visible', timeout: 10_000 });
    const savedDocument = (await savedEditor.locator('.view-line').allTextContents())
      .join('\n')
      .replaceAll('\u00a0', ' ');
    expect(savedDocument).toBe(replacement);
    for (const [id, value] of objectSettings) {
      const actual = id.split('.').reduce<unknown>((section, key) => {
        if (typeof section !== 'object' || section === null) return undefined;
        return (section as Record<string, unknown>)[key];
      }, updatedSettings);
      expect(actual).toMatchObject(value as Record<string, unknown>);
    }
    await page.keyboard.press('Control+W');
  }

  const scalarSettings = Object.entries(settings).filter(([, value]) => typeof value !== 'object');
  if (scalarSettings.length === 0) return;

  await openSettingsUI(page, scope);
  const debugAria = getEnvironmentVariable('E2E_ARIA_DEBUG') === '1';

  for (const [id, value] of scalarSettings) {
    if (typeof value !== 'string') continue;
    // Debug visibility: log an aria snapshot before each search
    if (debugAria) {
      try {
        const aria = await page.locator('body').ariaSnapshot();
        Console.log(`[ARIA before ${id}]\n${aria}`).pipe(Effect.runSync);
      } catch {}
    }

    await performSearch(page)(id);

    const row = settingRow(page, id);

    if (debugAria) {
      Console.log(`[upsertSettings] using deterministic locator for ${id}: ${row.toString()}`).pipe(Effect.runSync);
      // Capture HTML to debug selector issues - look for settings results
      try {
        const settingsBody = page.locator('.settings-body, .settings-tree-container, [class*="settings"]').first();
        const html = await settingsBody.innerHTML();
        Console.log(`[upsertSettings] Settings results HTML:\n${html.slice(0, 12_000)}`).pipe(Effect.runSync);
        // Also try to find any element with data-id containing our search term
        const allDataIds = await page.locator('[data-id]').all();
        const dataIds = await Promise.all(allDataIds.map(el => el.getAttribute('data-id')));
        Console.log(`[upsertSettings] All data-id attributes found: ${dataIds.filter(Boolean).join(', ')}`).pipe(
          Effect.runSync
        );
      } catch {}
    }

    await row.waitFor({ state: 'attached', timeout: 15_000 });

    await row.waitFor({ state: 'visible', timeout: 30_000 });
    if (debugAria) {
      try {
        const rowHtml = await row.innerHTML();
        Console.log(`[HTML setting row ${id}]\n${rowHtml.slice(0, 4000)}`).pipe(Effect.runSync);
      } catch {}
    }

    // Check if this is a checkbox setting (value is "true" or "false")
    const checkbox = row.getByRole('checkbox').first();
    const isCheckboxSetting = (value === 'true' || value === 'false') && (await checkbox.count()) > 0;

    if (isCheckboxSetting) {
      // Handle checkbox setting
      await checkbox.waitFor({ timeout: 30_000 });
      const isChecked = await checkbox.isChecked();
      const desiredChecked = value === 'true';
      if (isChecked !== desiredChecked) {
        await checkbox.click();
        await expect(checkbox).toHaveAttribute('aria-checked', desiredChecked ? 'true' : 'false', { timeout: 10_000 });
      }
    } else {
      // Check if this is a dropdown/select setting (combobox)
      const combobox = row.getByRole('combobox').first();
      const comboboxCount = await combobox.count();

      if (comboboxCount > 0) {
        // Handle dropdown/select setting
        await combobox.waitFor({ timeout: 30_000 });

        // Check if this is a native HTML select or custom VS Code dropdown
        const isNativeSelect = (await combobox.evaluate(el => el.tagName)) === 'SELECT';

        if (isNativeSelect) {
          // Desktop: Use native select API
          await combobox.selectOption(value);
        } else {
          // Web: Use custom dropdown interaction
          await combobox.click({ timeout: 5000 });

          // Wait for dropdown options to appear and select the desired value
          // VS Code dropdowns show options in monaco-list-row elements
          const option = page
            .locator('.monaco-list-row[role="option"]')
            .filter({ hasText: new RegExp(`^${value}$`, 'i') });
          await option.waitFor({ state: 'visible', timeout: 10_000 });
          await option.click();
        }

        // Verify the value was set
        await expect(combobox).toHaveValue(value, { timeout: 10_000 });
      } else {
        // Handle textbox or spinbutton setting.
        const roleTextbox = row.getByRole('textbox').first();
        const roleSpinbutton = row.getByRole('spinbutton').first();

        const textboxCount = await roleTextbox.count();

        const inputElement = textboxCount > 0 ? roleTextbox : roleSpinbutton;
        await inputElement.waitFor({ timeout: 30_000 });
        if ((await inputElement.inputValue()) !== value) {
          await inputElement.fill(value);
          await inputElement.blur();
          // VS Code debounces writes across text settings. Read a fresh result from configuration before the next edit.
          await expect
            .poll(
              async () => {
                await performSearch(page)('');
                await row.waitFor({ state: 'hidden', timeout: 5000 });
                await performSearch(page)(id);
                return (await inputElement.inputValue({ timeout: 5000 })) === value;
              },
              { message: `Wait for ${scope} setting ${id} to persist`, timeout: 10_000 }
            )
            .toBe(true);
        }
      }
    }

    if (debugAria) {
      try {
        const ariaAfter = await page.locator('body').ariaSnapshot();
        Console.log(`[ARIA after ${id}]\n${ariaAfter}`).pipe(Effect.runSync);
      } catch {}
    }
  }

  // Wait for VS Code to persist settings to disk before closing the tab
  // VS Code writes settings asynchronously, and closing too quickly cancels the write
  await page.waitForTimeout(2000);

  // Close the settings overlay/tab so callers can open command palette etc.
  await closeSettingsTab(page);
};
