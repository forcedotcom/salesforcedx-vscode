/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { parseSubject, shouldIncludeInVscodeReleaseNotes } from './changelogBody/changelogBody.mts';

describe('Apex Node changelog scopes', () => {
  it.each(['apex', 'apex-node'])('omits %s-scoped features from VS Code release notes', scope => {
    const parsed = Option.getOrUndefined(parseSubject(`feat(${scope}): Colorized report (#8867)`));

    expect(parsed).toMatchObject({ type: 'feat', scope, pr: 8867, message: 'Colorized report' });
    expect(shouldIncludeInVscodeReleaseNotes(parsed?.scope)).toBe(false);
  });

  it('keeps other and unscoped feature commits eligible', () => {
    expect(shouldIncludeInVscodeReleaseNotes('apex-testing')).toBe(true);
    expect(shouldIncludeInVscodeReleaseNotes(undefined)).toBe(true);
  });
});
