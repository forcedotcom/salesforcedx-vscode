/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getVideoName } from '../../../src/shared/videoUtils';

describe('getVideoName', () => {
  it('joins the project, every title segment, flow label, and initial retry index in order', () => {
    const testInfo = {
      project: { name: 'desktop-electron' },
      titlePath: ['sample.spec.ts', 'Suite', 'Test'],
      retry: 0
    };

    expect(getVideoName(testInfo, 'save-results')).toBe(
      'desktop-electron-sample.spec.ts-Suite-Test-save-results-retry-0'
    );
  });

  it('replaces each run of unsupported characters with one hyphen and preserves supported characters', () => {
    const testInfo = {
      project: { name: 'Web / Chromium' },
      titlePath: ['specs/sample.spec.ts', 'Case?!#42'],
      retry: 0
    };

    expect(getVideoName(testInfo, 'save--query_2 / results')).toBe(
      'Web-Chromium-specs-sample.spec.ts-Case-42-save--query_2-results-retry-0'
    );
  });

  it('trims leading hyphens after sanitizing the joined name', () => {
    const testInfo = { project: { name: '?!--chromium' }, titlePath: ['case'], retry: 0 };

    expect(getVideoName(testInfo, 'flow')).toBe('chromium-case-flow-retry-0');
  });

  it('defaults to the Playwright retry index and accepts an explicit override of zero', () => {
    const testInfo = { project: { name: 'chromium' }, titlePath: ['case'], retry: 2 };

    expect(getVideoName(testInfo, 'flow')).toBe('chromium-case-flow-retry-2');
    expect(getVideoName(testInfo, 'flow', 0)).toBe('chromium-case-flow-retry-0');
  });
});
