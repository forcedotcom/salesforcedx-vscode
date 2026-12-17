/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { describe, expect, it } from 'vitest';
import apexLogPackageJson from '../packages/salesforcedx-vscode-apex-log/package.json' with { type: 'json' };
import corePackageJson from '../packages/salesforcedx-vscode-core/package.json' with { type: 'json' };
import soqlBuilderUiPackageJson from '../packages/soql-builder-ui/package.json' with { type: 'json' };
import { shouldUpdateVersion } from './releasePackageSelection.mts';

describe('shouldUpdateVersion', () => {
  it('marks real VSIX extension packages for version updates, including ones without their own sha256 script', () => {
    expect(shouldUpdateVersion(apexLogPackageJson)).toBe(true);
    expect(shouldUpdateVersion(corePackageJson)).toBe(true);
  });

  it('does not mark the private, non-VSIX soql-builder-ui workspace for version updates', () => {
    expect(shouldUpdateVersion(soqlBuilderUiPackageJson)).toBe(false);
  });
});
