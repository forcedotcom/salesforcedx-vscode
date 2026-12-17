/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import {
  clearOutputChannel,
  createApexClass,
  createAndDeployApexTestClass,
  deployCurrentSourceToOrg,
  ensureOutputPanelOpen,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  hasTitle,
  isDesktop,
  openFileByName,
  recordTestSteps,
  resetContainerWorkbench,
  selectOutputChannel,
  selectQuickInputOptionByTyping,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  setupNonTrackingOrgAndAuth,
  upsertSettings,
  validateNoCriticalErrors,
  verifyNoTestRunInProgress,
  waitForOutputChannelText,
  webviewActiveFrame
} from '@salesforce/playwright-vscode-ext';

import packageNls from '../../../package.nls.json';
import { isContainer, sharedTest as test } from '../fixtures';
import { COVERED_BG_RGBA, PINNED_THEME, TEST_RUN_TIMEOUT, TEST_SETUP_TIMEOUT, UNCOVERED_BG_RGBA } from '../constants';
import { waitForApexTestRuns } from '../helpers/testExplorerHelpers';
import { waitForApexRunOutputLine } from '../helpers/waitForApexRunOutputLine';

// Runs desktop + web (apexTestingE2E.yml) + container. UI-only (no Node fs / VS Code API) so
// behavior is identical across platforms. The status-bar toggle is located by its tooltip via
// accessible name — VS Code derives a status bar entry's aria-label from its tooltip
// (workbench.*.main.js `ariaLabel: entry.tooltip || entry.label`), which holds across Electron,
// web, and the container's desktop build. Theme is pinned (constants.ts PINNED_THEME) so the
// covered/uncovered RGBA constants resolve identically; re-capture those RGBA values if
// PINNED_THEME ever changes. This scenario needs a class with one covered and one uncovered
// branch, so both desktop/web and container author uniquely-named classes rather than reusing the
// seeded fixture classes.

/**
 * Count `.view-overlays` decoration divs whose computed background-color exactly matches
 * `targetRgba`. The colorizer renders covered/uncovered line backgrounds as decoration divs nested
 * under `.view-overlays` (matched here via `.view-overlays > div > div`); matching by the
 * pinned-theme RGBA isolates the coverage decorations from unrelated overlays (e.g. the
 * current-line highlight).
 */
const countOverlaysWithBg = async (editor: ReturnType<Page['locator']>, targetRgba: string): Promise<number> =>
  editor.evaluate((el, rgba) => {
    const children = el.querySelectorAll('.view-overlays > div > div');
    return Array.from(children).filter(child => getComputedStyle(child).backgroundColor === rgba).length;
  }, targetRgba);

test.beforeEach(async ({ page }) => {
  if (isContainer) {
    await resetContainerWorkbench(page);
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Apex Testing');
    await clearOutputChannel(page);
  }
});

// The container reuses one workspace across specs (desktop gets a fresh one per test). Left on,
// coverage retrieval switches later specs' Apex Testing output to the detailed-coverage table.
test.afterEach(async ({ page }) => {
  if (isContainer) {
    await upsertSettings(page, { 'salesforcedx-vscode-apex-testing.retrieve-test-code-coverage': 'false' });
  }
});

test('Code coverage colorizer: green covered + red uncovered lines, cleared on toggle-off', async ({
  page
}, testInfo) => {
  test.setTimeout(TEST_SETUP_TIMEOUT + TEST_RUN_TIMEOUT);
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);

  const className = `ColorizerBranch${Date.now()}`;
  const testClassName = `ColorizerBranchTest${Date.now()}`;
  const editor = page.locator(`.monaco-editor[data-uri$="${className}.cls"]`).first();

  await test.step('setup: pin theme + enable coverage retrieval', async () => {
    // The container uses its boot org, already authed at startup.
    if (!isContainer) {
      await setupNonTrackingOrgAndAuth(page);
    }
    await ensureSecondarySideBarHidden(page);
    await upsertSettings(page, {
      'workbench.colorTheme': PINNED_THEME,
      'salesforcedx-vscode-apex-testing.retrieve-test-code-coverage': 'true'
    });
  });

  await test.step('deploy NON-test branch class (one path covered, one not)', async () => {
    // The test exercises ONLY the true branch, so the else branch line stays uncovered.
    const branchContent = [
      `public class ${className} {`,
      '    public static Integer pick(Boolean flag) {',
      '        if (flag) {',
      '            return 1;',
      '        } else {',
      '            return 2;',
      '        }',
      '    }',
      '}'
    ].join('\n');
    await createApexClass(page, className, branchContent);
    // Web auto-deploys on save; desktop and the container (desktop build) deploy explicitly.
    if (isDesktop() || isContainer) {
      await deployCurrentSourceToOrg(page, { waitViaOutputChannel: true });
    }
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Salesforce Metadata', TEST_RUN_TIMEOUT);
    await waitForOutputChannelText(page, { expectedText: className, timeout: TEST_RUN_TIMEOUT });
  });

  await test.step('deploy test class exercising only the covered (true) path', async () => {
    const testContent = [
      '@isTest',
      `public class ${testClassName} {`,
      '    @isTest',
      '    static void coversTruePath() {',
      `        System.assertEquals(1, ${className}.pick(true), 'true path returns 1');`,
      '    }',
      '}'
    ].join('\n');
    await createAndDeployApexTestClass(page, testClassName, testContent);
  });

  await test.step('run the test class via command palette (coverage enabled)', async () => {
    await executeCommandWithCommandPalette(page, packageNls.apex_test_run_text);
    await selectQuickInputOptionByTyping(page, testClassName);
  });

  await test.step('measure first and repeat opens of covered workspace source', async () => {
    await waitForApexTestRuns(page);
    const view = await webviewActiveFrame(page, hasTitle('Apex Test Runs'));
    const row = view.getByRole('row').filter({ hasText: `${testClassName}.coversTruePath` });
    const link = row.getByRole('button', { name: `${className} · ${testClassName}.coversTruePath`, exact: true });
    const measureOpen = async () => {
      await openFileByName(page, `${testClassName}.cls`);
      await expect(editor).toBeHidden();
      await expect(link).toBeVisible();
      const start = performance.now();
      await link.click();
      await expect(editor).toBeVisible({ timeout: 15_000 });
      return Math.round(performance.now() - start);
    };
    await testInfo.attach('coverage-source-open-ms', {
      body: JSON.stringify({ firstOpen: await measureOpen(), repeatOpen: await measureOpen() }),
      contentType: 'application/json'
    });
  });

  await test.step('verify the completed Apex run output', async () => {
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Apex Testing');
    await waitForApexRunOutputLine(page, '=== Test Summary');
    await waitForApexRunOutputLine(page, 'Ended SFDX: Run Apex Tests');
    await verifyNoTestRunInProgress(page);
  });

  await recordTestSteps(page, testInfo, 'toggle-coverage', async () => {
    await test.step('open NON-test class and toggle colorizer ON', async () => {
      await openFileByName(page, `${className}.cls`);
      await editor.waitFor({ state: 'visible', timeout: 15_000 });
      await editor.locator('.view-line').first().waitFor({ state: 'visible', timeout: 10_000 });

      const toggle = page.getByRole('button', { name: /Highlight Apex Code Coverage/ });
      await toggle.waitFor({ state: 'visible', timeout: 15_000 });
      await toggle.click();
    });

    await test.step('GATE: no missing-coverage notification', async () => {
      // getCoverageData throws (surfacing colorizer_no_code_coverage_* as a warning notification)
      // when test-result*.json with codecoverage is absent. Its absence proves coverage JSON was written.
      const noCoverageNotification = page
        .locator('.notification-list-item')
        .filter({ hasText: /No (code coverage|test run) information was found/i });
      await expect(noCoverageNotification, 'colorizer coverage gate: no missing-coverage notification').toHaveCount(0);
    });

    await test.step('assert >=1 green (covered) and >=1 red (uncovered) line highlighted', async () => {
      await expect
        .poll(() => countOverlaysWithBg(editor, COVERED_BG_RGBA), {
          message: `expected >=1 covered (green ${COVERED_BG_RGBA}) overlay`,
          timeout: 15_000
        })
        .toBeGreaterThan(0);
      await expect
        .poll(() => countOverlaysWithBg(editor, UNCOVERED_BG_RGBA), {
          message: `expected >=1 uncovered (red ${UNCOVERED_BG_RGBA}) overlay`,
          timeout: 15_000
        })
        .toBeGreaterThan(0);
    });

    await test.step('toggle colorizer OFF and assert all highlighting cleared', async () => {
      const toggle = page.getByRole('button', { name: /Highlight Apex Code Coverage/ });
      await toggle.click();
      await expect
        .poll(() => countOverlaysWithBg(editor, COVERED_BG_RGBA), {
          message: 'expected zero covered (green) overlays after toggle-off',
          timeout: 15_000
        })
        .toBe(0);
      await expect
        .poll(() => countOverlaysWithBg(editor, UNCOVERED_BG_RGBA), {
          message: 'expected zero uncovered (red) overlays after toggle-off',
          timeout: 15_000
        })
        .toBe(0);
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
