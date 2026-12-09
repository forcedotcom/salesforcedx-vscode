/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mergeTests } from '@playwright/test';
import { createDesktopTest, flowTest, MINIMAL_ORG_ALIAS } from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

const desktopTestOptions = {
  fixturesDir: __dirname,
  recordVideo: false,
  orgAlias: MINIMAL_ORG_ALIAS,
  additionalExtensionDirs: ['salesforcedx-vscode-metadata'],
  disableOtherExtensions: false,
  userSettings: {
    'chat.disableAIFeatures': true,
    'git.terminalAuthentication': false,
    'git.autofetch': false
  }
};

export const desktopTest = mergeTests(createDesktopTest(desktopTestOptions), flowTest);

export const noOrgDesktopTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    additionalExtensionDirs: ['salesforcedx-vscode-metadata'],
    disableOtherExtensions: false,
    userSettings: {
      'chat.disableAIFeatures': true,
      'git.terminalAuthentication': false,
      'git.autofetch': false
    }
  }).extend({
    workspaceDir: async ({ workspaceDir }, use) => {
      // A local null target masks the Salesforce CLI global default for this test workspace.
      await fs.writeFile(path.join(workspaceDir, '.sf', 'config.json'), JSON.stringify({ 'target-org': null }));
      await use(workspaceDir);
    }
  }),
  flowTest
);

export const emptyWorkspaceDesktopTest = mergeTests(
  createDesktopTest({
    fixturesDir: __dirname,
    recordVideo: false,
    emptyWorkspace: true,
    additionalExtensionDirs: ['salesforcedx-vscode-metadata'],
    disableOtherExtensions: false,
    userSettings: {
      'chat.disableAIFeatures': true,
      'git.terminalAuthentication': false,
      'git.autofetch': false
    }
  }),
  flowTest
);

const createMultiPackageWorkspace = async (): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-e2e-multi-pkg-'));
  await Promise.all([
    fs.writeFile(
      path.join(dir, 'sfdx-project.json'),
      JSON.stringify(
        {
          packageDirectories: [
            { path: 'force-app', default: true },
            { path: 'extra-pkg' }
          ],
          namespace: '',
          sfdcLoginUrl: 'https://login.salesforce.com',
          sourceApiVersion: '64.0'
        },
        null,
        2
      )
    ),
    fs.mkdir(path.join(dir, 'force-app', 'main', 'default', 'classes'), { recursive: true }),
    fs.mkdir(path.join(dir, 'extra-pkg', 'classes'), { recursive: true }),
    fs.mkdir(path.join(dir, '.sf'), { recursive: true })
  ]);
  return dir;
};

export const multiPackageNoOrgDesktopTest = noOrgDesktopTest.extend<{ workspaceDir: string }>({
  workspaceDir: async ({}, use) => {
    const dir = await createMultiPackageWorkspace();
    await use(dir);
  }
});
