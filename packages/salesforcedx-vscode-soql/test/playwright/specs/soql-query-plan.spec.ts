/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  clearOutputChannel,
  createApexClass,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  resetContainerWorkbench,
  saveFile,
  selectOutputChannel,
  setupConsoleMonitoring,
  setupMinimalOrgAndAuth,
  setupNetworkMonitoring,
  getVideoName,
  startVideoRecording,
  validateNoCriticalErrors,
  verifyCommandExists,
  waitForExtensionsActivated,
  waitForOutputChannelText
} from '@salesforce/playwright-vscode-ext';
import { isContainer, test } from '../fixtures';
import { createSoqlFile, replaceSoqlQuery, selectInlineSoql, soqlTextEditor } from '../fixtures/soqlEditor';
import packageNls from '../../../package.nls.json';

// "Query plan retrieved successfully" comes from i18n key query_plan_complete
const PLAN_COMPLETE_TEXT = 'Query plan retrieved successfully';
const SOQL_CHANNEL = 'SOQL';
// Unique per run so container's shared, persistent workbench never collides across specs or retries.
const SOQL_FILE = `MySoqlQueryPlanFile${Date.now()}`;
const SOQL_QUERY = 'SELECT Id, Name FROM Account LIMIT 10';
const APEX_CLASS = 'SoqlQueryPlanSelection';
// Put inline SOQL on its own line so the fixture can select exactly `[SELECT ...]`.
// The selection command must strip the Apex brackets before execution.
const APEX_CLASS_CONTENT = `public with sharing class ${APEX_CLASS} {
  public static List<Account> getAccounts() {
    return new List<Account>(
      [${SOQL_QUERY}]
    );
  }
}`;
// executeQueryPlan calls vscChannel.show() in its finally block — the Output panel opens automatically.
// Waiting for it directly avoids racing with ensureOutputPanelOpen.
const OUTPUT_PANEL = '[id="workbench.panel.output"]';

// Shared persistent workbench in container mode: reset editors + notifications between specs.
test.beforeEach(async ({ page }) => {
  if (isContainer) {
    await resetContainerWorkbench(page);
  }
});

test('SOQL Query Plan: code lens, current file, selected text via command palette', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);

  // Container boots with an authenticated org.
  if (!isContainer) {
    await test.step('set up scratch org and authentication', () => setupMinimalOrgAndAuth(page));
  }
  await test.step('wait for SOQL workbench readiness', async () => {
    if (!isContainer) {
      await waitForExtensionsActivated(page);
    }
    await ensureSecondarySideBarHidden(page);
    await verifyCommandExists(page, packageNls.soql_open_new_text_editor, 120_000);
  });

  const videoName = getVideoName(testInfo, 'query-plan');
  const stopRecording = await startVideoRecording(page, testInfo, videoName);
  try {
    const editor = soqlTextEditor(page, SOQL_FILE);
    await test.step('open the SOQL text editor', () => createSoqlFile(page, SOQL_FILE));
    await test.step('enter and verify the Account query', async () => {
      await replaceSoqlQuery(editor, SOQL_QUERY);
      await saveFile(page);
    });

    await test.step('get query plan via "Get Query Plan" code lens', async () => {
      const planLens = editor.getByRole('button', { name: 'Get Query Plan' });
      await expect(planLens, '"Get Query Plan" code lens should be visible').toBeVisible({ timeout: 15_000 });

      await planLens.click();

      // Get Query Plan always uses REST API — no API-picker quick input is shown
      // executeQueryPlan calls vscChannel.show() in finally — wait for the panel to open naturally
      await page.locator(OUTPUT_PANEL).waitFor({ state: 'visible', timeout: 30_000 });
      await selectOutputChannel(page, SOQL_CHANNEL);
      await waitForOutputChannelText(page, { expectedText: PLAN_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('get query plan with current file via command palette', async () => {
      const soqlTab = page.getByRole('tab', { name: `${SOQL_FILE}.soql`, exact: true });
      await soqlTab.click();

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);

      await executeCommandWithCommandPalette(page, packageNls.query_plan_document_text);

      // Get Query Plan does not prompt for API type
      await waitForOutputChannelText(page, { expectedText: PLAN_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('create the Apex class and clear the SOQL output channel', async () => {
      // The selection command is only offered in Apex files (.cls/.trigger/.apex), where inline SOQL lives
      await createApexClass(page, APEX_CLASS, APEX_CLASS_CONTENT);

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);
    });

    await test.step('select and verify the full inline SOQL query in Apex', () =>
      selectInlineSoql(page, APEX_CLASS, SOQL_QUERY));

    await test.step('get query plan with currently selected text via command palette', async () => {
      // Pass preserveSelection so the shared helper skips the `.monaco-workbench` click before F1;
      // that click lands in the editor and clears the selection, which would make
      // `editorHasSelection` false and hide this command from the palette.
      await executeCommandWithCommandPalette(page, packageNls.query_plan_selection_text, undefined, {
        preserveSelection: true
      });

      // Get Query Plan does not prompt for API type
      await waitForOutputChannelText(page, { expectedText: PLAN_COMPLETE_TEXT, timeout: 30_000 });
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  } finally {
    await stopRecording();
  }
});
