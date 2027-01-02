/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  closeWelcomeTabs,
  ensureSecondarySideBarHidden,
  recordTestSteps,
  setupConsoleMonitoring,
  validateNoCriticalErrors,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect } from '@playwright/test';
import { desktopTest as test } from '../fixtures/desktopFixtures';
import { createLwc, openLwcFile, waitForLwcLspReady } from '../utils/lwcUtils';

test.beforeEach(async ({ page }) => {
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);
  await ensureSecondarySideBarHidden(page);
});

test('LWC LSP restarts when sfdx-project.json packageDirectories change', async ({ page, workspaceDir }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);

  const consoleErrors = setupConsoleMonitoring(page);
  const sfdxProjectPath = path.join(workspaceDir, 'sfdx-project.json');
  const indexPath = path.join(workspaceDir, '.sfdx', 'indexes', 'lwc', 'custom-components.json');
  const utilsComponent = path.join(workspaceDir, 'utils', 'main', 'default', 'lwc', 'utilsComp');

  await test.step('seed a component in a package directory that is not registered yet', async () => {
    await fs.mkdir(utilsComponent, { recursive: true });
    await fs.writeFile(
      path.join(utilsComponent, 'utilsComp.js'),
      "import { LightningElement } from 'lwc'; export default class UtilsComp extends LightningElement {}",
      'utf-8'
    );
  });

  await test.step('create initial Lightning Web Component in force-app', async () => {
    await createLwc(page, 'initialComp');
  });

  await test.step('open LWC HTML file to activate language status item', async () => {
    await openLwcFile(page, 'initialComp.html');
  });

  await test.step('wait for LWC LSP to finish initial indexing', async () => {
    await waitForLwcLspReady(page);
  });

  await test.step('verify the initial index excludes the unregistered component', async () => {
    await expect(async () => {
      const index = await fs.readFile(indexPath, 'utf-8');
      expect(index).toContain('initialComp.js');
      expect(index).not.toContain('utilsComp.js');
    }).toPass({ timeout: 30_000 });
  });

  await recordTestSteps(page, testInfo, 'restart-on-project-change', async () => {
    await test.step('modify sfdx-project.json to add a new package directory', async () => {
      const sfdxProjectContent = await fs.readFile(sfdxProjectPath, 'utf-8');
      const sfdxProject = JSON.parse(sfdxProjectContent) as {
        packageDirectories: Array<{ path: string; default?: boolean }>;
      };
      sfdxProject.packageDirectories.push({ path: 'utils', default: false });
      await fs.writeFile(sfdxProjectPath, JSON.stringify(sfdxProject, null, 2), 'utf-8');
    });

    await test.step('verify the restarted server indexes components from both packages', async () => {
      await expect.poll(() => fs.readFile(indexPath, 'utf-8'), { timeout: 30_000 }).toContain('utilsComp.js');
      expect(await fs.readFile(indexPath, 'utf-8')).toContain('initialComp.js');
    });

    await validateNoCriticalErrors(test, consoleErrors);
  });
});
