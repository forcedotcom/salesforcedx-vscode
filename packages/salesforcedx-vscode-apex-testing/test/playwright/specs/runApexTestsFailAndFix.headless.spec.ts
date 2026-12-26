/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, type Page } from '@playwright/test';
import {
  clearOutputChannel,
  createAndDeployApexTestClass,
  deployCurrentSourceToOrg,
  ensureOutputPanelOpen,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  hasContent,
  isDesktop,
  NOTIFICATION_LIST_ITEM,
  openFileByName,
  replaceLineInOpenFile,
  recordTestSteps,
  resetContainerWorkbench,
  selectOutputChannel,
  selectQuickInputOptionByTyping,
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  setupNonTrackingOrgAndAuth,
  validateNoCriticalErrors,
  verifyNoTestRunInProgress,
  waitForOutputChannelText,
  waitForRunApexTestsProgressNotificationGone,
  webviewActiveFrame
} from '@salesforce/playwright-vscode-ext';

import packageNls from '../../../package.nls.json';
import { isContainer, sharedTest as test } from '../fixtures';
import { TEST_RUN_TIMEOUT, TEST_SETUP_TIMEOUT } from '../constants';
import { CMD_TOGGLE_MAXIMIZED_PANEL } from '../helpers/testExplorerHelpers';
import { waitForApexMethodPassLine, waitForApexRunOutputLine } from '../helpers/waitForApexRunOutputLine';

const ACCOUNT_SERVICE_CONTENT = [
  'public with sharing class AccountService {',
  '\tpublic Account createAccount(String accountName, String accountNumber, String tickerSymbol) {',
  '\t\tAccount newAcct = new Account(',
  '\t\t\tName = accountName,',
  '\t\t\tAccountNumber = accountNumber,',
  '\t\t\tTickerSymbol = accountNumber',
  '\t\t);',
  '\t\treturn newAcct;',
  '\t}',
  '}'
].join('\n');

const ACCOUNT_SERVICE_TEST_CONTENT = [
  '@IsTest',
  'private class AccountServiceTest {',
  '\t@IsTest',
  '\tstatic void should_create_account() {',
  "\t\tString acctName = 'Salesforce';",
  "\t\tString acctNumber = 'SFDC';",
  "\t\tString tickerSymbol = 'CRM';",
  '\t\tTest.startTest();',
  '\t\tAccountService service = new AccountService();',
  '\t\tAccount newAcct = service.createAccount(acctName, acctNumber, tickerSymbol);',
  '\t\tinsert newAcct;',
  '\t\tTest.stopTest();',
  '\t\tList<Account> accts = [ SELECT Id, Name, AccountNumber, TickerSymbol FROM Account WHERE Id = :newAcct.Id ];',
  "\t\tSystem.assertEquals(1, accts.size(), 'should have found new account');",
  "\t\tSystem.assertEquals(acctName, accts[0].Name, 'incorrect name');",
  "\t\tSystem.assertEquals(acctNumber, accts[0].AccountNumber, 'incorrect account number');",
  "\t\tSystem.assertEquals(tickerSymbol, accts[0].TickerSymbol, 'incorrect ticker symbol');",
  '\t}',
  '}'
].join('\n');

const COMPLETION_NOTIFICATION_PATTERN = /successfully ran|completed with \d+ failing test\(s\)/;

const runAccountServiceTestViaPalette = async (page: Page, testClassName: string): Promise<void> => {
  await executeCommandWithCommandPalette(page, packageNls.apex_test_run_text);
  await selectQuickInputOptionByTyping(page, testClassName, { quickInputTimeout: 60_000, optionTimeout: 30_000 });
};

const waitForApexTestRunToComplete = async (page: Page): Promise<void> => {
  const runProgress = page
    .locator(NOTIFICATION_LIST_ITEM)
    .filter({ hasText: /SFDX: Run Apex Tests/ })
    .filter({ has: page.getByRole('button', { name: 'Cancel' }) });
  await expect(runProgress).toBeVisible({ timeout: 30_000 });
  await waitForRunApexTestsProgressNotificationGone(page, { timeout: TEST_RUN_TIMEOUT });
  await verifyNoTestRunInProgress(page, TEST_RUN_TIMEOUT);
};

test.beforeEach(async ({ page }) => {
  if (isContainer) {
    await resetContainerWorkbench(page);
    await ensureOutputPanelOpen(page);
    await selectOutputChannel(page, 'Apex Testing');
    await clearOutputChannel(page);
  }
});

// Both runs surface their outcome and report in Apex Test Runs.
test('Run Apex Tests: fail then fix via deploy and redeploy', async ({ page }, testInfo) => {
  test.setTimeout(TEST_SETUP_TIMEOUT + TEST_RUN_TIMEOUT);
  const consoleErrors = setupConsoleMonitoring(page);
  const networkErrors = setupNetworkMonitoring(page);
  const className = `AccountService${Date.now()}`;
  const testClassName = `${className}Test`;

  await test.step('setup', async () => {
    // The container uses its boot org, already authed at startup.
    if (!isContainer) {
      await setupNonTrackingOrgAndAuth(page);
    }
    await ensureSecondarySideBarHidden(page);
  });

  await test.step('deploy buggy AccountService class', async () => {
    await createAndDeployApexTestClass(
      page,
      className,
      ACCOUNT_SERVICE_CONTENT.replaceAll('AccountService', className)
    );
  });

  await test.step('deploy AccountServiceTest class', async () => {
    await createAndDeployApexTestClass(
      page,
      testClassName,
      ACCOUNT_SERVICE_TEST_CONTENT.replaceAll('AccountService', className)
    );
  });

  await recordTestSteps(page, testInfo, 'fail-fix-rerun', async () => {
    await test.step('run AccountServiceTest via Command Palette (expected to fail)', async () => {
      await runAccountServiceTestViaPalette(page, testClassName);
    });

    await test.step('verify failing test output', async () => {
      await waitForApexTestRunToComplete(page);

      const results = await webviewActiveFrame(page, hasContent('apex-test-results'));
      const row = results.getByRole('row').filter({ hasText: `${testClassName}.should_create_account` });
      await expect(row.getByText('Failed', { exact: true })).toBeVisible();
      await expect(
        page.locator(NOTIFICATION_LIST_ITEM).filter({ hasText: COMPLETION_NOTIFICATION_PATTERN })
      ).toHaveCount(0);
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Apex Testing');
      await executeCommandWithCommandPalette(page, CMD_TOGGLE_MAXIMIZED_PANEL);
      await waitForApexRunOutputLine(
        page,
        'incorrect ticker symbol',
        /System\.AssertException: Assertion Failed:\s*incorrect ticker symbol: Expected: CRM, Actual:\s*SFDC/
      );
      // Restore panel before continuing
      await executeCommandWithCommandPalette(page, CMD_TOGGLE_MAXIMIZED_PANEL);
      const summaryHeader = '=== Test Summary';
      const failedTestsHeader = '=== Failed Tests';
      const method = `${testClassName}.should_create_account`;
      // Filter the virtualized output so the headings and the failed row are rendered together.
      const filter = page.getByRole('textbox', { name: /Filter \(e\.g\./ }).first();
      await filter.fill([summaryHeader, failedTestsHeader, method].join(','));
      await filter.press('Enter');
      const output = page.getByRole('document', { name: /^Apex Testing - Output/ }).locator('.view-lines');
      // Monaco uses non-breaking spaces and can wrap the method name after the dot.
      const headings = [summaryHeader, failedTestsHeader].map(header => header.replaceAll(' ', '\\s')).join('.*');
      const failedRow = `\\bFail\\s+${method.replace('.', '\\.\\s*')}\\b`;
      await expect(output).toContainText(new RegExp(`${headings}.*${failedRow}`, 's'));
      await filter.clear();
      await filter.press('Enter');
      await clearOutputChannel(page);
      await verifyNoTestRunInProgress(page);
    });

    await test.step('clear Salesforce Metadata channel before redeploy', async () => {
      // Clear so the wait below sees only the redeploy's output, not the previous deploys'.
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Salesforce Metadata');
      await clearOutputChannel(page);
    });

    await test.step('open AccountService.cls and fix bug on line 6', async () => {
      await openFileByName(page, `${className}.cls`);
      await replaceLineInOpenFile(page, 6, '\t\t\tTickerSymbol = tickerSymbol');
    });

    await test.step('redeploy fixed AccountService.cls', async () => {
      if (isDesktop() || isContainer) {
        // Desktop and the container (no push-or-deploy-on-save) both need an explicit redeploy.
        await deployCurrentSourceToOrg(page, { waitViaOutputChannel: true });
      } else {
        // Web: save-on-deploy already triggered by replaceLineInOpenFile's File: Save.
        // Wait for the deploy completion line — same signal desktop uses — instead of just the
        // class name (which would also match the prior AccountServiceTest deploy line).
        await ensureOutputPanelOpen(page);
        await selectOutputChannel(page, 'Salesforce Metadata');
        await waitForOutputChannelText(page, { expectedText: 'Deployed Source', timeout: TEST_RUN_TIMEOUT });
      }
    });

    await test.step('rerun AccountServiceTest (expected to pass)', async () => {
      await runAccountServiceTestViaPalette(page, testClassName);
    });

    await test.step('open the passing run report from Apex Test Runs', async () => {
      await waitForApexTestRunToComplete(page);
      const results = await webviewActiveFrame(page, hasContent('apex-test-results'));
      const row = results.getByRole('row').filter({ hasText: `${testClassName}.should_create_account` });
      await expect(row.getByText('Passed', { exact: true })).toBeVisible();
      await expect(
        page.locator(NOTIFICATION_LIST_ITEM).filter({ hasText: COMPLETION_NOTIFICATION_PATTERN })
      ).toHaveCount(0);
      await results.getByRole('button', { name: 'View Report' }).click();
      // Confirm a markdown preview tab opened for the test-result-*.md report.
      await expect(page.getByRole('tab', { name: /test-result-[a-zA-Z0-9]+\.md/ }).first()).toBeVisible({
        timeout: 10_000
      });
    });

    await test.step('verify passing run output channel content', async () => {
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Apex Testing');
      await executeCommandWithCommandPalette(page, CMD_TOGGLE_MAXIMIZED_PANEL);
      // The output panel virtualizes older lines; assert the summary values below, while the Apex formatter unit
      // snapshots cover the section title.
      await waitForApexRunOutputLine(page, 'Outcome              Passed');
      await waitForApexRunOutputLine(page, 'Tests Ran            1');
      await waitForApexRunOutputLine(page, 'Passed               1 (100%)');
      await waitForApexMethodPassLine(page, `${testClassName}.should_create_account`);
      await waitForApexRunOutputLine(page, 'Ended SFDX: Run Apex Tests');
      await verifyNoTestRunInProgress(page);
      await executeCommandWithCommandPalette(page, CMD_TOGGLE_MAXIMIZED_PANEL);
    });
    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  });
});
