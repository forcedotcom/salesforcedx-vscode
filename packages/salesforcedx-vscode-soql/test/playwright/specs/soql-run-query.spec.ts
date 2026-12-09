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
  selectQuickInputOption,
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

// "records returned" comes from i18n key data_query_complete: 'Query complete with %d records returned'
const QUERY_COMPLETE_TEXT = 'records returned';
const SOQL_CHANNEL = 'SOQL';
// Unique per run so container's shared, persistent workbench never collides across specs or retries.
const SOQL_FILE = `MySoqlRunQueryFile${Date.now()}`;
const SOQL_QUERY = 'SELECT Id, Name FROM Account LIMIT 10';
const APEX_CLASS = 'SoqlRunQuerySelection';
// Put inline SOQL on its own line so the fixture can select exactly `[SELECT ...]`.
// The selection command must strip the Apex brackets before execution.
const APEX_CLASS_CONTENT = `public with sharing class ${APEX_CLASS} {
  public static List<Account> getAccounts() {
    return new List<Account>(
      [${SOQL_QUERY}]
    );
  }
}`;
// dataQuery calls vscChannel.show() when done — the Output panel opens automatically.
// Waiting for it directly avoids racing with ensureOutputPanelOpen.
const OUTPUT_PANEL = '[id="workbench.panel.output"]';

// Shared persistent workbench in container mode: reset editors + notifications between specs.
test.beforeEach(async ({ page }) => {
  if (isContainer) {
    await resetContainerWorkbench(page);
  }
});

test('SOQL Run Query: code lens, current file, selected text via command palette', async ({ page }, testInfo) => {
  // Desktop default is 60s on macOS (120s on win32). This spec runs six query paths; sibling SOQL specs use 180s.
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

  const videoName = getVideoName(testInfo, 'run-query');
  const stopRecording = await startVideoRecording(page, testInfo, videoName);
  try {
    const editor = soqlTextEditor(page, SOQL_FILE);
    const soqlTab = page.getByRole('tab', { name: `${SOQL_FILE}.soql`, exact: true });
    await test.step('open the SOQL text editor', () => createSoqlFile(page, SOQL_FILE));
    await test.step('enter and verify the Account query', async () => {
      await replaceSoqlQuery(editor, SOQL_QUERY);
      await saveFile(page);
    });

    await test.step('run query via "Run Query" code lens', async () => {
      const runQueryLens = editor.getByRole('button', { name: 'Run Query' });
      await expect(runQueryLens, '"Run Query" code lens should be visible').toBeVisible({ timeout: 15_000 });

      await runQueryLens.click();

      // Code lens path always shows an API-type quick pick (REST API vs Tooling API).
      // Clicking the option (rather than pressing Enter) is more reliable on desktop-electron
      // where Enter sometimes doesn't register on the active quick pick.
      await selectQuickInputOption(page, /^REST API/, {
        quickInputVisibleTimeout: 10_000,
        optionVisibleTimeout: 10_000
      });

      // dataQuery calls vscChannel.show() when done — wait for the panel to open naturally
      await page.locator(OUTPUT_PANEL).waitFor({ state: 'visible', timeout: 30_000 });
      await selectOutputChannel(page, SOQL_CHANNEL);
      await waitForOutputChannelText(page, { expectedText: QUERY_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('execute SOQL query with current file via command palette', async () => {
      await soqlTab.click();

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);

      await executeCommandWithCommandPalette(page, packageNls.data_query_document_text);

      await selectQuickInputOption(page, /^REST API/, {
        quickInputVisibleTimeout: 10_000,
        optionVisibleTimeout: 10_000
      });

      await waitForOutputChannelText(page, { expectedText: QUERY_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('create the Apex class and clear the SOQL output channel', async () => {
      // The selection command is only offered in Apex files (.cls/.trigger/.apex), where inline SOQL lives
      await createApexClass(page, APEX_CLASS, APEX_CLASS_CONTENT);

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);
    });

    await test.step('select and verify the full inline SOQL query in Apex', () =>
      selectInlineSoql(page, APEX_CLASS, SOQL_QUERY));

    await test.step('execute SOQL query with currently selected text via command palette', async () => {
      // Pass preserveSelection so the shared helper skips the `.monaco-workbench` click before F1;
      // that click lands in the editor and clears the selection, which would make
      // `editorHasSelection` false and hide this command from the palette.
      await executeCommandWithCommandPalette(page, packageNls.data_query_selection_text, undefined, {
        preserveSelection: true
      });

      await selectQuickInputOption(page, /^REST API/, {
        quickInputVisibleTimeout: 10_000,
        optionVisibleTimeout: 10_000
      });

      await waitForOutputChannelText(page, { expectedText: QUERY_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('enter and verify the Tooling API query', async () => {
      await soqlTab.click();

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);

      await replaceSoqlQuery(editor, 'SELECT Id, Name FROM ApexClass LIMIT 5');
      await saveFile(page);
    });

    await test.step('run query via Tooling API', async () => {
      const runQueryLens = editor.getByRole('button', { name: 'Run Query' });
      await expect(runQueryLens, '"Run Query" code lens should be visible').toBeVisible({ timeout: 15_000 });
      await runQueryLens.click();

      await selectQuickInputOption(page, /^Tooling API/, {
        quickInputVisibleTimeout: 10_000,
        optionVisibleTimeout: 10_000
      });

      await waitForOutputChannelText(page, { expectedText: QUERY_COMPLETE_TEXT, timeout: 30_000 });
    });

    await test.step('enter and verify the ALL ROWS query', async () => {
      await soqlTab.click();

      await selectOutputChannel(page, SOQL_CHANNEL);
      await clearOutputChannel(page);

      await replaceSoqlQuery(editor, 'SELECT Id, Name FROM Account LIMIT 10 ALL ROWS');
      await saveFile(page);
    });

    await test.step('run query ending in ALL ROWS routes to /queryAll', async () => {
      const runQueryLens = editor.getByRole('button', { name: 'Run Query' });
      await expect(runQueryLens, '"Run Query" code lens should be visible').toBeVisible({ timeout: 15_000 });

      await runQueryLens.click();
      await selectQuickInputOption(page, /^REST API/, {
        quickInputVisibleTimeout: 10_000,
        optionVisibleTimeout: 10_000
      });

      // Query completing is the durable cross-mode signal that the strip-and-route worked: the org rejects
      // literal ALL ROWS on /queryAll, so a successful "records returned" proves the clause was stripped and
      // routed via scanAll. (Network interception via waitForRequest only works in web/renderer, not the
      // desktop/Electron extension host where the Node HTTP call is invisible to Playwright — so it is not used.)
      await waitForOutputChannelText(page, { expectedText: QUERY_COMPLETE_TEXT, timeout: 30_000 });
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  } finally {
    await stopRecording();
  }
});
