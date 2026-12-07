/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  isDesktop,
  startVideoRecording,
  verifyCommandDoesNotExist,
  verifyCommandExists,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import packageNls from '../../../package.nls.json';
import { nonProjectServicesTest as test, verifyProjectWorkDeferred } from '../fixtures/projectActivationFixtures';

test.skip(!isDesktop(), 'Requires the desktop extension host');

test('adding a manifest starts deferred Services project work without reloading', async ({
  page,
  workspaceDir
}, testInfo) => {
  await waitForVSCodeWorkbench(page);
  const stopRecording = await startVideoRecording(page, testInfo);
  try {
    await test.step('verify Services defers project work before any Salesforce command', async () => {
      await verifyProjectWorkDeferred(workspaceDir);
      await verifyCommandDoesNotExist(page, packageNls.project_info_text);
    });

    await test.step('add a manifest externally and verify project commands appear', async () => {
      await fs.mkdir(path.join(workspaceDir, 'force-app'));
      await fs.writeFile(
        path.join(workspaceDir, 'sfdx-project.json'),
        JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }], sourceApiVersion: '64.0' })
      );
      await verifyCommandExists(page, packageNls.project_info_text, 30_000);
    });
  } finally {
    await stopRecording();
  }
});
