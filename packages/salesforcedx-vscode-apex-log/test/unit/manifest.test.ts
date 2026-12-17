/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import apexLog from '../../package.json';

it('configures Apex Log command telemetry with the same PFT settings as Apex Testing', () => {
  const manifest = new URL('../../../salesforcedx-vscode-apex-testing/package.json', import.meta.url);
  const apexTesting: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
  for (const key of ['productFeatureId', 'o11yUploadEndpoint', 'enableO11y'] as const) {
    expect(apexLog[key]).toBeTypeOf('string');
    expect(apexTesting).toHaveProperty(key, apexLog[key]);
  }
});
