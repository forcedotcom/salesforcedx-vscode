/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import { createDesktopTest } from '../../../src/fixtures/createDesktopTest';
import {
  ensureOutputPanelOpen,
  selectOutputChannel,
  clearOutputChannel,
  outputChannelContains,
  waitForOutputChannelText
} from '../../../src/pages/outputChannel';
import { waitForVSCodeWorkbench, closeWelcomeTabs, isDesktop } from '../../../src/utils/helpers';
import { ensureSecondarySideBarHidden } from '../../../src/utils/workflows';
import { EDITOR } from '../../../src/utils/locators';
import { test as sharedTest } from '../fixtures/index';

const test = isDesktop()
  ? createDesktopTest({
      fixturesDir: `${__dirname}/../fixtures`,
      testExtensionPaths: ['test/playwright/fixtureExtensions/outputChannel']
    })
  : sharedTest;

const OUTPUT_PANEL_ID = '[id="workbench.panel.output"]';
const outputPanelViewLines = (page: Page) => page.locator(OUTPUT_PANEL_ID).locator(`${EDITOR} .view-lines`);
const outputFilterInput = (page: Page) => page.getByRole('textbox', { name: /Filter \(e\.g\./ }).first();

test.describe('Output Channel', () => {
  test.beforeEach(async ({ page }) => {
    await waitForVSCodeWorkbench(page);
    await closeWelcomeTabs(page);
    await ensureSecondarySideBarHidden(page);
  });

  test('should open output panel', async ({ page }) => {
    await test.step('Open output panel', async () => {
      await ensureOutputPanelOpen(page);
    });

    await test.step('Verify output panel is visible', async () => {
      const outputPanel = page.locator('.part.panel.bottom .composite.title', { hasText: 'Output' });
      await expect(outputPanel).toBeVisible();
    });
  });

  test('should select output channel', async ({ page }) => {
    await test.step('Open output panel', async () => {
      await ensureOutputPanelOpen(page);
    });

    await test.step('Select Tasks channel', async () => {
      await selectOutputChannel(page, 'Tasks');
    });

    await test.step('Verify channel is selected', async () => {
      const channelSelector = page.locator('[id="workbench.panel.output"]').locator('select.monaco-select-box');
      await channelSelector.waitFor({ state: 'attached', timeout: 5000 });
      await expect(channelSelector).toHaveValue('Tasks', { timeout: 5000 });
    });
  });

  test('should wait for output text', async ({ page }) => {
    await test.step('Open output panel', async () => {
      await ensureOutputPanelOpen(page);
    });

    await test.step('Select Salesforce Services channel', async () => {
      await selectOutputChannel(page, 'Salesforce Services');
    });

    await test.step('Wait for text in output', async () => {
      // Salesforce Services channel should have service initialization messages
      await waitForOutputChannelText(page, { expectedText: 'Salesforce', timeout: 10_000 });
    });
  });

  test('fails on a channel marker even when the same line contains the expected text', async ({ page }) => {
    const desktop = isDesktop();
    const testPage = desktop ? page : await page.context().newPage();
    const markerLine = 'Ended SFDX: Run Apex Tests[UnknownException] other side closed';
    if (desktop) {
      // Select fixture output backed by a real model; Monaco can discard manually inserted DOM lines on rerender.
      await selectOutputChannel(testPage, 'Playwright Output Fixture');
    } else {
      await testPage.setContent(`
        <div id="workbench.panel.output">
          <div class="monaco-editor">
            <div class="view-lines" tabindex="0">${markerLine}</div>
          </div>
        </div>
        <input aria-label="Filter (e.g. text)" />
      `);
    }

    await expect(
      waitForOutputChannelText(testPage, {
        expectedText: 'Ended SFDX: Run Apex Tests',
        timeout: 5000,
        failIfChannelIncludes: ['UnknownException', 'other side closed']
      })
    ).rejects.toThrow(
      `Output channel included UnknownException, other side closed. Last visible content: ${markerLine}`
    );
    if (!desktop) await testPage.close();
  });

  test('should check if output contains text', async ({ page }) => {
    await test.step('Open output panel', async () => {
      await ensureOutputPanelOpen(page);
    });

    await test.step('Select Salesforce Services channel', async () => {
      await selectOutputChannel(page, 'Salesforce Services');
    });

    await test.step('Check if output contains text', async () => {
      expect(await outputChannelContains(page, 'Salesforce'), 'Should find matching output').toBe(true);
      expect(
        await outputChannelContains(page, 'zzz_nonexistent_term_zzz', { timeout: 1000 }),
        'Should report missing output'
      ).toBe(false);
    });
  });

  test('should filter output channel content', async ({ page }) => {
    // Use the default per-test timeout (60s on desktop). Overriding to 15s here is too tight on
    // Windows because `selectOutputChannel` can take up to ~30s internally on first call, and the
    // subsequent filter steps each have ~5-15s of their own retries.
    const viewLines = () => page.locator(OUTPUT_PANEL_ID).locator(`${EDITOR} .view-line`);

    await test.step('open output panel and select high-volume channel', async () => {
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Window');
    });

    await test.step('wait for content', async () => {
      await expect(async () => {
        const count = await viewLines().count();
        expect(count, 'channel should have multiple lines').toBeGreaterThan(3);
      }).toPass({ timeout: 5000 });
    });

    await test.step('apply matching filter and verify content remains', async () => {
      const input = outputFilterInput(page);
      await expect(input, 'filter input should be visible').toBeVisible({ timeout: 5000 });
      await input.focus();
      await input.fill('Window');
      await expect(input).toHaveValue('Window', { timeout: 2000 });
      await input.press('Enter');

      await expect(async () => {
        const text = ((await outputPanelViewLines(page).textContent()) ?? '').replaceAll('\u00A0', ' ');
        expect(text.toLowerCase(), 'filtered output should contain matching term').toContain('window');
      }).toPass({ timeout: 5000 });
    });

    await test.step('apply non-existent filter and verify content disappears', async () => {
      const input = outputFilterInput(page);
      await input.focus();
      await input.fill('zzz_nonexistent_term_zzz');
      await expect(input).toHaveValue('zzz_nonexistent_term_zzz', { timeout: 2000 });
      await input.press('Enter');

      // setHiddenAreas should hide all lines; Monaco may keep one empty placeholder line
      await expect(async () => {
        const count = await viewLines().count();
        expect(count, 'at most one empty line should remain with non-existent filter').toBeLessThanOrEqual(1);
        const text = ((await outputPanelViewLines(page).textContent()) ?? '').trim();
        expect(text.length, 'output should be empty with non-existent filter').toBe(0);
      }).toPass({ timeout: 5000 });
    });

    await test.step('clear filter and verify content restores', async () => {
      const input = outputFilterInput(page);
      await input.focus();
      await input.fill('');
      await input.press('Enter');

      await expect(async () => {
        const count = await viewLines().count();
        expect(count, 'lines should return after clearing filter').toBeGreaterThan(3);
      }).toPass({ timeout: 5000 });
    });
  });

  test('should clear output channel', async ({ page }) => {
    await test.step('Open output panel', async () => {
      await ensureOutputPanelOpen(page);
    });

    await test.step('Select Window channel', async () => {
      await selectOutputChannel(page, 'Window');
    });

    await test.step('Clear output channel and verify', async () => {
      // clearOutputChannel already verifies the channel is completely cleared internally
      await clearOutputChannel(page);
      const codeArea = page.locator('[id="workbench.panel.output"]').locator(`${EDITOR} .view-lines`);
      const text = await codeArea.textContent();
      expect(text?.trim().length ?? 0, 'Output channel should be completely cleared with no text left').toBe(0);
    });
  });
});
