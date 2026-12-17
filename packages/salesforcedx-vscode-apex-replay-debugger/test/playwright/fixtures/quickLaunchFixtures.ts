/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  createDesktopTest,
  createMinimalOrg,
  env,
  execAsync,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  MINIMAL_ORG_ALIAS,
  openFileByName,
  recordTestSteps,
  waitForExtensionsActivated
} from '@salesforce/playwright-vscode-ext';
import { build } from 'esbuild';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const testClass = 'ReplayQuickLaunch';
const testClassSource = [
  `@IsTest public class ${testClass} {`,
  '  @IsTest static void selectedFails() {',
  "    System.debug('selected replay method');",
  "    Assert.fail('expected replay failure');",
  '  }',
  '  @IsTest static void notSelected() {',
  "    System.debug('other replay method');",
  '  }',
  '}',
  ''
].join('\n');
const apexClassMetadata = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata">',
  '  <apiVersion>64.0</apiVersion>',
  '  <status>Active</status>',
  '</ApexClass>',
  ''
].join('\n');

const prepareWorkspace = async (workspaceDir: string): Promise<void> => {
  const classesDir = path.join(workspaceDir, 'force-app', 'main', 'default', 'classes');
  await fs.mkdir(classesDir, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(classesDir, `${testClass}.cls`), testClassSource),
    fs.writeFile(path.join(classesDir, `${testClass}.cls-meta.xml`), apexClassMetadata)
  ]);
  await execAsync(
    `sf project deploy start --source-dir force-app/main/default/classes --target-org ${MINIMAL_ORG_ALIAS} --ignore-conflicts --wait 10`,
    { cwd: workspaceDir, env }
  );
};

const desktopTest = createDesktopTest({
  fixturesDir: __dirname,
  useVsix: true,
  recordVideo: false,
  orgAlias: MINIMAL_ORG_ALIAS,
  marketplaceExtensions: ['salesforce.apex-language-server-extension'],
  additionalExtensionDirs: [
    'salesforcedx-vscode-core',
    'salesforcedx-vscode-apex-log',
    'salesforcedx-vscode-apex-testing',
    'salesforcedx-vscode-metadata'
  ],
  testExtensionPaths: ['test/playwright/fixtureExtensions/quickLaunch'],
  beforeLaunch: async () => {
    await createMinimalOrg();
    await build({
      entryPoints: [path.join(__dirname, '../fixtureExtensions/quickLaunch/extension.ts')],
      outfile: path.join(__dirname, '../fixtureExtensions/quickLaunch/out/extension.cjs'),
      bundle: true,
      platform: 'node',
      external: ['vscode']
    });
  },
  prepareWorkspace,
  userSettings: {
    'salesforcedx-vscode-core.useMetadataExtensionCommands': true,
    'salesforcedx-vscode-apex-testing.retrieve-test-code-coverage': true
  }
});

desktopTest.beforeEach(async ({ page }) => {
  await waitForExtensionsActivated(page);
  await openFileByName(page, `${testClass}.cls`);
  await expect(page.getByRole('button', { name: /Apex-LS-TS Server Ready/ })).toBeVisible({ timeout: 120_000 });
});

export const quickLaunchTest = desktopTest.extend<{ testClass: string }>({
  testClass: [
    async ({ page }, use, testInfo) => {
      await ensureSecondarySideBarHidden(page);
      await openFileByName(page, `${testClass}.cls`);
      const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="${testClass}.cls"]`);
      await editor.locator('.view-line').filter({ hasText: 'selected replay method' }).click();
      await page.keyboard.press('F9');
      await expect(
        editor.locator('.codicon-debug-breakpoint').first(),
        'Replay must pause in the selected method'
      ).toBeVisible();
      await recordTestSteps(page, testInfo, 'quick-launch', () => use(testClass));
    },
    { timeout: 300_000 }
  ]
});
