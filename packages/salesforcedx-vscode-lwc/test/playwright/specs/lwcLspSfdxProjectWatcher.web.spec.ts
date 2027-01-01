/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { expect, test, type Page } from '@playwright/test';
import {
  closeAllEditors,
  closeWelcomeTabs,
  DIRTY_EDITOR,
  EDITOR_WITH_URI,
  ensureSecondarySideBarHidden,
  EXPLORER_INLINE_INPUT,
  focusMonacoInput,
  focusOnFilesExplorer,
  openFileByName,
  openFileFromExplorerTree,
  recordTestSteps,
  saveFile,
  selectAll,
  waitForVSCodeWorkbench
} from '@salesforce/playwright-vscode-ext';
import { createLwc } from '../utils/lwcUtils';

const indexFile = 'custom-components.json';

const savePackageDirectories = async (page: Page, secondDirectory: string): Promise<void> => {
  await openFileFromExplorerTree(page, 'sfdx-project.json');
  const editor = page.locator(`${EDITOR_WITH_URI}[data-uri^="memfs:"][data-uri$="/sfdx-project.json"]`);
  await focusMonacoInput(editor);
  await selectAll(page);
  await page.keyboard.press('Delete');
  const config = JSON.stringify({
    packageDirectories: [{ path: 'force-app', default: true }, { path: secondDirectory }]
  });
  await page.keyboard.insertText(config);
  await expect(editor.locator('.view-lines')).toHaveText(config);
  await saveFile(page);
  await expect(page.locator(DIRTY_EDITOR)).toHaveCount(0);
};

test('LWC LSP refreshes package-directory discovery after a config change in memfs', async ({ page }, testInfo) => {
  await waitForVSCodeWorkbench(page);
  await closeWelcomeTabs(page);
  await ensureSecondarySideBarHidden(page);

  await test.step('seed a component in each of three memfs package directories', async () => {
    await createLwc(page, 'primaryComp');
    for (const directory of ['secondary', 'replacement']) {
      const component = `${directory}Comp`;
      // With the root-level config selected, Explorer creates files relative to the workspace root.
      await openFileFromExplorerTree(page, 'sfdx-project.json');
      await page.getByRole('button', { name: 'New File...' }).click();
      const input = page.locator(EXPLORER_INLINE_INPUT);
      await input.fill(`${directory}/lwc/${component}/${component}.js`);
      await input.press('Enter');
      const editor = page.locator(
        `${EDITOR_WITH_URI}[data-uri^="memfs:"][data-uri$="/${directory}/lwc/${component}/${component}.js"]`
      );
      await focusMonacoInput(editor);
      await page.keyboard.insertText(
        "import { LightningElement } from 'lwc'; export default class extends LightningElement {}"
      );
      await saveFile(page);
      await expect(page.locator(DIRTY_EDITOR)).toHaveCount(0);
    }
  });

  await test.step('open the initial index from the Explorer so Quick Open can find it', async () => {
    await focusOnFilesExplorer(page);
    await page.getByRole('button', { name: 'Collapse Folders in Explorer' }).click();
    await openFileFromExplorerTree(page, indexFile, ['dx-project', '.sfdx', 'indexes', 'lwc']);
  });

  const assertIndexedPackages = async (included: string, excluded: string): Promise<void> => {
    await expect(async () => {
      await closeAllEditors(page);
      await openFileByName(page, indexFile);
      // This isolated workspace has only three components, so the full index fits in the editor viewport.
      const index = page.locator(
        `${EDITOR_WITH_URI}[data-uri^="memfs:"][data-uri$="/custom-components.json"] .view-lines`
      );
      await expect(index).toContainText('primaryComp.js');
      await expect(index).toContainText(included);
      await expect(index).not.toContainText(excluded);
    }).toPass({ timeout: 60_000 });
  };

  await recordTestSteps(page, testInfo, 'refresh-web-package-directories', async () => {
    await test.step('index only the two registered packages', async () => {
      await savePackageDirectories(page, 'secondary');
      await assertIndexedPackages('secondaryComp.js', 'replacementComp.js');
    });

    await test.step('replace one package and verify the restarted server refreshes the index', async () => {
      await savePackageDirectories(page, 'replacement');
      await assertIndexedPackages('replacementComp.js', 'secondaryComp.js');
    });
  });
});
