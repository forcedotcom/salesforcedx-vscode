/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect } from '@playwright/test';
import {
  closeWelcomeTabs,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  goToDefinition,
  recordTestSteps,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  TAB,
  validateNoCriticalErrors,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import { isContainer, sharedTest as test } from '../fixtures';
import { createLwc, openLwcFile, waitForLwcLspReady } from '../utils/lwcUtils';
import { disableDeployOnSaveWeb } from '../utils/lwcWebScratchAuth';

test.beforeEach(async ({ page }) => {
  // The containerTest fixture already awaited workbench readiness before handing over `page`.
  if (!isContainer) {
    await waitForVSCodeWorkbench(page);
  }
  await closeWelcomeTabs(page);
  await disableDeployOnSaveWeb(page);
  await ensureSecondarySideBarHidden(page);
});

test('LWC LSP Go to Definition navigates from HTML property binding to JS class property', async ({
  page
}, testInfo) => {
  test.setTimeout(3 * 60 * 1000);

  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  // Unique per-run name: the container's shared workbench would otherwise collide with a bundle another
  // spec (or an earlier run) already created. Harmless where each test gets a fresh workspace.
  // The `gtdHtmlComp` prefix triggers the greeting/{greeting} template seed in createLwc.
  const componentName = `gtdHtmlComp${Date.now()}`;
  const htmlFile = `${componentName}.html`;
  const jsFile = `${componentName}.js`;

  await test.step('create component via SFDX and open HTML (template patched after create)', async () => {
    await createLwc(page, componentName);
    await openLwcFile(page, htmlFile);
  });

  await test.step('wait for LWC LSP to finish indexing', async () => {
    await waitForLwcLspReady(page);
  });

  await recordTestSteps(page, testInfo, 'go-to-html-binding-definition', async () => {
    await test.step('position cursor on the {greeting} binding in the HTML template', async () => {
      const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="${htmlFile}"]`);
      await editor.getByText('{greeting}', { exact: true }).click();
    });

    await test.step('execute Go to Definition', async () => {
      await goToDefinition(page);
    });

    await test.step('verify navigation targets the JS class field location', async () => {
      const jsTab = page.locator(TAB).filter({ hasText: jsFile });
      await expect(jsTab, 'Go to Definition should activate the JS editor').toHaveAttribute('aria-selected', 'true', {
        timeout: 15_000
      });
      const declaration = page
        .locator(`${EDITOR_WITH_URI}[data-uri$="${jsFile}"] .view-line`)
        .filter({ hasText: /greeting\s*=/ });
      // Monaco can add indentation while typing the fixture. Assert where the field actually starts.
      await expect(page.locator('[id="status.editor.selection"]')).toHaveText(
        `Ln 4, Col ${(await declaration.innerText()).indexOf('greeting') + 1}`
      );
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
