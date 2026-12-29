/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import { reloadWindow } from '@salesforce/playwright-vscode-ext';
import { auraEnabledDesktopTest as test } from '../fixtures/auraEnabledDesktopFixture';
import {
  generateAuraEnabledEsr,
  setWorkspaceApiVersion,
  setupWorkbenchAndAuth,
  validateAndDeployEsr,
  writeAuraEnabledClass
} from '../utils/oasHelpers';

test.setTimeout(360_000);

test('OAS: validates and deploys generated ESR XML with embedded YAML', async ({ page, workspaceDir, recordFlow }) => {
  const className = 'OasEmbeddedYaml';
  const xmlFilename = `${className}.externalServiceRegistration-meta.xml`;

  await test.step('set up the workspace and org', async () => {
    await setupWorkbenchAndAuth(page);
    await setWorkspaceApiVersion(workspaceDir);
    await writeAuraEnabledClass(workspaceDir, className);
    await reloadWindow(page);
  });

  await recordFlow('generate-and-deploy-embedded-yaml', async () => {
    await test.step('generate an ESR from an AuraEnabled class', async () => {
      await generateAuraEnabledEsr(page, workspaceDir, className);
      await expect(page.getByRole('tab', { name: xmlFilename })).toBeVisible();
    });

    await test.step('validate and deploy the generated XML', async () => {
      await validateAndDeployEsr(page, xmlFilename, xmlFilename);
    });
  });
});
