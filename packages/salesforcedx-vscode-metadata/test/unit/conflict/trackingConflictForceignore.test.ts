/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ForceIgnore, RegistryAccess } from '@salesforce/source-deploy-retrieve';
import { filePathsFromMetadataComponent } from '@salesforce/source-deploy-retrieve/lib/src/utils/filePathGenerator';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trackingConflictForceignore } from '../../playwright/fixtures/trackingConflictForceignore';

describe('Apex conflict fixture forceignore', () => {
  it('ignores generated widget parent and child paths without hiding Apex or other experiences', async () => {
    const projectDir = await mkdtemp(join(tmpdir(), 'conflict-forceignore-'));
    try {
      await writeFile(join(projectDir, '.forceignore'), trackingConflictForceignore);
      const forceIgnore = ForceIgnore.findAndCreate(projectDir);
      const registry = new RegistryAccess();
      // These are the same SDR path conversions used by source-tracking's remote-change filtering.
      const cases = [
        ['DigitalExperienceBundle', 'fragment_space/DefaultWidgetSpace', true],
        ['DigitalExperience', 'fragment_space/DefaultWidgetSpace.sfdc_cms__languageSettings/languages', true],
        ['ApexClass', 'ConflictTest', false],
        ['DigitalExperienceBundle', 'fragment_space/OtherSpace', false],
        ['DigitalExperience', 'fragment_space/OtherSpace.sfdc_cms__languageSettings/languages', false],
        ['DigitalExperienceBundle', 'other_space/DefaultWidgetSpace', false],
        ['DigitalExperienceBundle', 'fragment_space/DefaultWidgetSpaceCustom', false],
        ['Profile', 'Admin', true]
      ] as const;
      cases.forEach(([type, fullName, ignored]) => {
        const paths = filePathsFromMetadataComponent(
          { type: registry.getTypeByName(type), fullName },
          join(projectDir, 'force-app')
        );
        expect(
          paths.some(filePath => forceIgnore.denies(filePath)),
          `${type}:${fullName}`
        ).toBe(ignored);
      });
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
