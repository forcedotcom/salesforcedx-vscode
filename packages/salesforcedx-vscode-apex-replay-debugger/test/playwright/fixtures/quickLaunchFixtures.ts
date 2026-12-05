/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  createApexClass,
  createDesktopTest,
  createMinimalOrg,
  EDITOR_WITH_URI,
  ensureOutputPanelOpen,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  hidePanel,
  MINIMAL_ORG_ALIAS,
  openFileByName,
  selectOutputChannel,
  setupMinimalOrgAndAuth,
  startVideoRecording,
  waitForOutputChannelText
} from '@salesforce/playwright-vscode-ext';
import { build } from 'esbuild';
import { join } from 'node:path';
import metadataNls from 'salesforcedx-vscode-metadata/package.nls.json';

const desktopTest = createDesktopTest({
  fixturesDir: __dirname,
  useVsix: true,
  recordVideo: false,
  orgAlias: MINIMAL_ORG_ALIAS,
  additionalExtensionDirs: [
    'salesforcedx-vscode-core',
    'salesforcedx-vscode-apex',
    'salesforcedx-vscode-apex-log',
    'salesforcedx-vscode-apex-testing',
    'salesforcedx-vscode-metadata'
  ],
  testExtensionPaths: ['test/playwright/fixtureExtensions/quickLaunch'],
  beforeLaunch: async () => {
    await createMinimalOrg();
    await build({
      entryPoints: [join(__dirname, '../fixtureExtensions/quickLaunch/extension.ts')],
      outfile: join(__dirname, '../fixtureExtensions/quickLaunch/out/extension.cjs'),
      bundle: true,
      platform: 'node',
      external: ['vscode']
    });
  },
  userSettings: {
    'salesforcedx-vscode-core.useMetadataExtensionCommands': true,
    'salesforcedx-vscode-apex-testing.retrieve-test-code-coverage': true
  }
});

export const quickLaunchTest = desktopTest.extend<{ testClass: string }>({
  testClass: [
    async ({ page }, use, testInfo) => {
      await setupMinimalOrgAndAuth(page);
      await ensureSecondarySideBarHidden(page);
      const testClass = `ReplayQuickLaunch_${Date.now().toString(36)}`;
      await createApexClass(
        page,
        testClass,
        [
          `@IsTest public class ${testClass} {`,
          '  @IsTest static void selectedFails() {',
          "    System.debug('selected replay method');",
          "    Assert.fail('expected replay failure');",
          '  }',
          '  @IsTest static void notSelected() {',
          "    System.debug('other replay method');",
          '  }',
          '}'
        ].join('\n')
      );
      await ensureOutputPanelOpen(page);
      await selectOutputChannel(page, 'Salesforce Metadata');
      await executeCommandWithCommandPalette(page, metadataNls.project_deploy_start_ignore_conflicts_default_org_text);
      await waitForOutputChannelText(page, { expectedText: 'Deployed Source', timeout: 120_000 });
      await hidePanel(page);
      await openFileByName(page, `${testClass}.cls`);
      const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="${testClass}.cls"]`);
      await editor.locator('.view-line').filter({ hasText: 'selected replay method' }).click();
      await page.keyboard.press('F9');
      await expect(
        editor.locator('.codicon-debug-breakpoint').first(),
        'Replay must pause in the selected method'
      ).toBeVisible();
      const stopRecording = await startVideoRecording(page, testInfo);
      try {
        await use(testClass);
      } finally {
        await stopRecording();
      }
    },
    { timeout: 300_000 }
  ]
});
