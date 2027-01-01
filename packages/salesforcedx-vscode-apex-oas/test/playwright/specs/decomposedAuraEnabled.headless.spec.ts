/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import { reloadWindow } from '@salesforce/playwright-vscode-ext';
import { auraEnabledDesktopTest as test } from '../fixtures/auraEnabledDesktopFixture';
import { getSfdxProjectJson } from '../testData/oasDocs';
import {
  generateAuraEnabledEsr,
  setupWorkbenchAndAuth,
  validateAndDeployEsr,
  writeAuraEnabledClass,
  writeWorkspaceFile
} from '../utils/oasHelpers';

test.setTimeout(360_000);

test('OAS: validates and deploys generated decomposed ESR YAML and XML', async ({ page, workspaceDir, recordFlow }) => {
  const className = 'OasDecomposedYaml';
  const yamlFilename = `${className}.yaml`;
  const xmlFilename = `${className}.externalServiceRegistration-meta.xml`;

  await test.step('set up the org and switch the workspace to decomposed ESR', async () => {
    await setupWorkbenchAndAuth(page);
    await writeWorkspaceFile(workspaceDir, 'sfdx-project.json', getSfdxProjectJson());
    await writeAuraEnabledClass(workspaceDir, className);
    await reloadWindow(page);
  });

  await recordFlow('generate-and-deploy-decomposed-yaml', async () => {
    await test.step('generate an ESR from an AuraEnabled class', async () => {
      await generateAuraEnabledEsr(page, workspaceDir, className);
      await expect(page.getByRole('tab', { name: yamlFilename })).toBeVisible();
      await expect(page.getByRole('tab', { name: xmlFilename })).toBeVisible();
    });

    await test.step('validate the generated YAML and deploy both files', async () => {
      await validateAndDeployEsr(page, yamlFilename, xmlFilename);
    });
  });
});
