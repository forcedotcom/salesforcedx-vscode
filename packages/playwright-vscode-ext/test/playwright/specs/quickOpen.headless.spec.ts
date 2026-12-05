/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { openFileByName } from '../../../src/utils/fileHelpers';
import { isDesktop } from '../../../src/utils/helpers';

test('Quick Open selects source rather than diff history across result re-renders', async ({ page }) => {
  test.skip(isDesktop(), 'Browser DOM harness exercises the web Quick Open shortcut, not the desktop command palette');
  await page.setContent(`
    <div class="monaco-workbench" style="height: 30px">Workbench</div>
    <div class="quick-input-widget">
      <input class="input" />
      <div class="quick-input-list" role="listbox">
        <div class="monaco-list-row" role="option" aria-label="remote//Retrieve4YO3MC.cls ↔ local//Retrieve4YO3MC.cls">remote//Retrieve4YO3MC.cls ↔ local//Retrieve4YO3MC.cls</div>
        <div id="source" class="monaco-list-row" role="option" aria-label="Retrieve4YO3MC.cls force-app/main/default/classes, recently opened">Retrieve4YO3MC.cls force-app/main/default/classes</div>
        <div class="monaco-list-row" role="option" aria-label="Retrieve4YO3MC.cls-meta.xml force-app/main/default/classes">Retrieve4YO3MC.cls-meta.xml force-app/main/default/classes</div>
        <div class="monaco-list-row" role="option" aria-label="Retrieve4YO3MCXcls force-app/main/default/classes">Retrieve4YO3MCXcls force-app/main/default/classes</div>
        <div class="monaco-list-row" role="option" aria-label="settings.json .vscode">settings.json .vscode</div>
      </div>
    </div>
    <div class="monaco-editor" data-uri="file:///Retrieve4YO3MC.cls">Source</div>
    <button role="tab" aria-selected="false">Retrieve4YO3MC.cls</button>
    <output aria-label="Clicked results"></output>
  `);
  await page.evaluate(() => {
    const source = document.getElementById('source')!;
    source.addEventListener(
      'pointerover',
      () => {
        document.querySelector('[role="option"]')!.remove();
        source.setAttribute('aria-label', 'Retrieve4YO3MC.cls force-app/main/default/classes, file results');
        source.parentElement!.appendChild(source);
      },
      { once: true }
    );
    document.querySelectorAll('[role="option"]').forEach(option => {
      option.addEventListener('click', () => {
        document.querySelector('output')!.textContent += `${option.getAttribute('aria-label')}\n`;
        document.querySelector('[role="tab"]')!.setAttribute('aria-selected', String(option === source));
      });
    });
  });

  await openFileByName(page, 'Retrieve4YO3MC.cls');
  // The re-render moved source behind similarly prefixed files. Reopening must still choose source.
  await openFileByName(page, 'Retrieve4YO3MC.cls');

  await expect(page.getByLabel('Clicked results'), 'Only the source result should be clicked').toHaveText(
    'Retrieve4YO3MC.cls force-app/main/default/classes, file results\nRetrieve4YO3MC.cls force-app/main/default/classes, file results'
  );
  await expect(
    page.getByRole('tab', { name: 'Retrieve4YO3MC.cls', exact: true }),
    'Source tab is active'
  ).toHaveAttribute('aria-selected', 'true');
});

test('Quick Open opens a workspace-root file whose name is followed directly by its result group', async ({ page }) => {
  test.skip(isDesktop(), 'Browser DOM harness exercises the web Quick Open shortcut, not the desktop command palette');
  // Observed in VS Code 1.148.0: no folder description at the workspace root. The group is part of
  // aria-label, while textContent concatenates the filename and separator without whitespace.
  await page.setContent(`
    <div class="monaco-workbench" style="height: 30px">Workbench</div>
    <div class="quick-input-widget">
      <input class="input" />
      <div class="quick-input-list" role="listbox">
        <div class="monaco-list-row" role="option" aria-label="sfdx-project.json, file results"><span>sfdx-project.json</span><span>file results</span></div>
      </div>
    </div>
    <div class="monaco-editor" data-uri="file:///sfdx-project.json">Source</div>
    <button role="tab" aria-selected="false">sfdx-project.json</button>
    <output aria-label="Clicked result"></output>
  `);
  await page.getByRole('option').evaluate(option => {
    option.addEventListener('click', () => {
      document.querySelector('output')!.textContent = option.getAttribute('aria-label');
      document.querySelector('[role="tab"]')!.setAttribute('aria-selected', 'true');
    });
  });

  await openFileByName(page, 'sfdx-project.json');

  await expect(page.getByLabel('Clicked result'), 'Root-file result was clicked').toHaveText(
    'sfdx-project.json, file results'
  );
  await expect(
    page.getByRole('tab', { name: 'sfdx-project.json', exact: true }),
    'Root-file tab is active'
  ).toHaveAttribute('aria-selected', 'true');
});
