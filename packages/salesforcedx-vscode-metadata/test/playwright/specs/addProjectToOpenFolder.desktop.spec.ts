/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  createDesktopTest,
  startVideoRecording,
  verifyCommandDoesNotExist,
  verifyCommandExists,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import packageNls from '../../../package.nls.json';

const test = createDesktopTest({
  fixturesDir: path.join(__dirname, '../fixtures'),
  emptyWorkspace: true,
  recordVideo: false
});

test('adding and removing sfdx-project.json updates project commands without reloading', async ({
  page,
  workspaceDir
}, testInfo) => {
  await waitForVSCodeWorkbench(page);
  const stopRecording = await startVideoRecording(page, testInfo);
  try {
    await test.step('verify project commands are unavailable in a non-project folder', async () => {
      await verifyCommandDoesNotExist(page, packageNls.project_info_text);
    });

    await test.step('add the project manifest and verify project commands appear', async () => {
      await fs.mkdir(path.join(workspaceDir, 'force-app'));
      await fs.writeFile(
        path.join(workspaceDir, 'sfdx-project.json'),
        JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }], sourceApiVersion: '64.0' })
      );
      await verifyCommandExists(page, packageNls.project_info_text, 30_000);
    });

    await test.step('remove the manifest and verify project commands disappear', async () => {
      await fs.unlink(path.join(workspaceDir, 'sfdx-project.json'));
      await verifyCommandDoesNotExist(page, packageNls.project_info_text);
    });
  } finally {
    await stopRecording();
  }
});
