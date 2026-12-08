/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  validateNoCriticalErrors,
  verifyCommandDoesNotExist,
  isDesktop
} from '@salesforce/playwright-vscode-ext';
import packageNls from '../../../package.nls.json';
import { emptyWorkspaceTest, isContainer, test as containerTest } from '../fixtures';

// The container runs this in its NON-project phase: the orchestrator opens the standard DX fixture
// first, then re-seeds coder.json to the container-noproject mount + restarts and runs this suite
// (test:container:noproject). It re-runs the extension verify gate after that restart, so reaching this
// spec there means the apex-log extension IS installed — a command missing from the palette is the
// project gate hiding it, not a failure to load the extension.
const test = isContainer ? containerTest : emptyWorkspaceTest;

(isDesktop() || isContainer ? test : test.skip.bind(test))(
  'Apex Log commands are hidden when no project is open',
  async ({ page, recordFlow }) => {
    const consoleErrors = setupConsoleMonitoring(page);
    const networkErrors = setupNetworkMonitoring(page);

    await recordFlow('no-project-commands', async () => {
      await test.step('verify all apex log commands are hidden', async () => {
        // Moved template commands
        await verifyCommandDoesNotExist(page, packageNls.apex_generate_class_text);
        await verifyCommandDoesNotExist(page, packageNls.apex_generate_trigger_text);

        // Open Anonymous Apex Script
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.createAnonymousApexScript']);

        // Get Apex Debug Logs
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.logGet']);
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.logView']);

        // Open Trace Flags
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.traceFlagsOpen']);

        // Execute Anonymous Apex (Document)
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.executeDocument']);

        // Execute Anonymous Apex (Selection)
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.executeSelection']);

        // Trace Flag commands
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.traceFlagsCreateForCurrentUser']);
        await verifyCommandDoesNotExist(page, packageNls['apexLog.command.traceFlagsDeleteForCurrentUser']);
      });
    });

    await validateNoCriticalErrors(test, consoleErrors, networkErrors);
  }
);
