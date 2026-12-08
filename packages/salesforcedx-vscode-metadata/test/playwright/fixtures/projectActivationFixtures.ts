/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import { createDesktopTest, createMinimalOrg } from '@salesforce/playwright-vscode-ext';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';

export const nonProjectServicesTest = createDesktopTest({
  fixturesDir: __dirname,
  emptyWorkspace: true,
  recordVideo: false,
  testExtensionPaths: ['test/playwright/fixtureExtensions/projectActivation']
});

export const globalTargetOrgTest = nonProjectServicesTest.extend<{
  globalOrg: Awaited<ReturnType<typeof createMinimalOrg>>;
}>({
  globalOrg: async ({}, use) => {
    await use(await createMinimalOrg());
  },
  launchEnvironment: async ({ globalOrg }, use, testInfo) => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'salesforce-global-org-home-'));
    const environment = {
      HOME: home,
      USERPROFILE: home,
      SF_USE_GENERIC_UNIX_KEYCHAIN: 'true',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      SF_TARGET_ORG: undefined,
      SFDX_DEFAULTUSERNAME: undefined,
      SF_PROJECT_ACTIVATION_USERNAME: globalOrg.sessionContext.username,
      SF_PROJECT_ACTIVATION_ORG_ID: globalOrg.sessionContext.orgId,
      SF_PROJECT_ACTIVATION_USER_ID: globalOrg.sessionContext.userId,
      SF_PROJECT_ACTIVATION_INSTANCE_URL: globalOrg.instanceUrl
    };
    try {
      // Generate a fresh file-based encryption key; never borrow the developer's keychain/key.json.
      await fs.mkdir(path.join(home, '.sfdx'));
      const authScript = path.resolve(__dirname, '../../../../../scripts/testGlobalOrgAuth.mts');
      await promisify(execFile)(process.execPath, [authScript], {
        env: { ...process.env, ...environment, SF_PROJECT_ACTIVATION_AUTH_MODE: 'save', SF_ACCESS_TOKEN: globalOrg.accessToken }
      });
      await promisify(execFile)(process.execPath, [authScript], {
        env: { ...process.env, ...environment, SF_PROJECT_ACTIVATION_AUTH_MODE: 'verify', SF_ACCESS_TOKEN: undefined }
      });
      await fs.mkdir(path.join(home, '.sf'), { recursive: true });
      await fs.writeFile(
        path.join(home, '.sf', 'config.json'),
        JSON.stringify({ 'target-org': globalOrg.sessionContext.username, 'org-api-version': globalOrg.instanceApiVersion })
      );
      // Electron keeps the real HOME (including its macOS Code Key storage). Only the test extension
      // host switches Salesforce's home, after VS Code starts and before Services activates.
      await use({ SF_PROJECT_ACTIVATION_HOME: home, NO_COLOR: '1', FORCE_COLOR: '0' });
    } finally {
      try {
        await fs.cp(path.join(home, '.sf', 'vscode-spans'), testInfo.outputPath('spans'), { recursive: true }).catch(error =>
          error.code === 'ENOENT' ? undefined : Promise.reject(error)
        );
      } finally {
        await fs.rm(home, { recursive: true, force: true });
      }
    }
  }
});

export const verifyProjectWorkDeferred = async (workspaceDir: string): Promise<void> => {
  await expect(async () => {
    expect(JSON.parse(await fs.readFile(path.join(workspaceDir, '.activation-state.json'), 'utf8'))).toMatchObject({
      servicesActive: true,
      initialOrg: expect.not.objectContaining({ username: expect.any(String) })
    });
  }, 'Services exposes its API without eagerly resolving an org outside a project').toPass({ timeout: 30_000 });
};
