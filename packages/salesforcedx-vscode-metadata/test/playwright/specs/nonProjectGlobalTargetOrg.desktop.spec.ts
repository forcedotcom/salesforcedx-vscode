/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  executeCommandWithCommandPalette,
  isDesktop,
  QUICK_INPUT_WIDGET,
  startVideoRecording,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import packageNls from '../../../package.nls.json';
import testNls from '../fixtureExtensions/projectActivation/package.nls.json';
import { globalTargetOrgTest as test, verifyServicesInactive } from '../fixtures/projectActivationFixtures';

test.skip(!isDesktop(), 'Requires the desktop extension host');

test('a non-SFDX folder with a global target org never receives metadata catalog writes', async ({
  page,
  workspaceDir,
  globalOrg,
  electronApp,
  launchEnvironment
}, testInfo) => {
  test.setTimeout(120_000);
  await waitForVSCodeWorkbench(page);
  const stopRecording = await startVideoRecording(page, testInfo);
  try {
    await test.step('verify the global target org does not activate Services on startup', async () => {
      await verifyServicesInactive(workspaceDir);
      expect(
        await electronApp.app.evaluate(({ app }) => app.getPath('home')),
        'Electron keeps the real home and macOS keychain'
      ).toBe(os.homedir());
      expect(
        JSON.parse(await fs.readFile(path.join(workspaceDir, '.activation-state.json'), 'utf8')),
        'Salesforce alone uses the isolated file keychain'
      ).toMatchObject({
        salesforceHome: launchEnvironment.SF_PROJECT_ACTIVATION_HOME,
        usesFileKeychain: true
      });
      expect(await fs.readdir(workspaceDir), 'The folder has no Salesforce project or local CLI config').not.toContain(
        'sfdx-project.json'
      );
      await expect(
        fs.access(path.join(workspaceDir, '.sf', 'config.json')),
        'No local target-org config exists'
      ).rejects.toMatchObject({ code: 'ENOENT' });
    });

    await test.step('activate the template consumer and wait for real global-org processing', async () => {
      await executeCommandWithCommandPalette(page, packageNls.project_generate_text);
      await expect(
        page.locator(QUICK_INPUT_WIDGET).getByRole('option', { name: /Standard/ }),
        'The template consumer is fully activated and has loaded project templates'
      ).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press('Escape');
      await executeCommandWithCommandPalette(page, testNls.wait_for_org_processing);
      await expect(async () => {
        expect(JSON.parse(await fs.readFile(path.join(workspaceDir, '.activation-state.json'), 'utf8'))).toMatchObject({
          servicesActive: true,
          orgProcessed: true,
          orgId: globalOrg.sessionContext.orgId,
          targetOrg: globalOrg.sessionContext.username
        });
      }, 'Services resolved the authenticated global target org and completed catalog persistence processing').toPass({
        timeout: 60_000
      });
    });

    await test.step('verify no catalog directories, snapshots or staging files were written', async () => {
      const entries = await fs.readdir(workspaceDir, { recursive: true });
      expect(
        entries.filter(entry => /metadata-catalog|catalog\.json/.test(entry)),
        'No metadata catalog artifacts exist anywhere in the non-project folder'
      ).toEqual([]);
    });
  } finally {
    await stopRecording();
  }
});
