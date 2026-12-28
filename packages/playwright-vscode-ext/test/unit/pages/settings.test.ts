/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { parseSettingsJson } from '../../../src/pages/settings';

describe('parseSettingsJson', () => {
  it('accepts line and block comments and preserves comment markers inside strings', () => {
    expect(
      parseSettingsJson(`{
      // User settings
      "editor.fontSize": 16,
      /* Extension settings */
      "extension.paths": ["https://example.com/*path*/"]
    }`)
    ).toEqual({
      'editor.fontSize': 16,
      'extension.paths': ['https://example.com/*path*/']
    });
  });

  it('reports the file, line and column for malformed input', () => {
    expect(() => parseSettingsJson('{\n  "enabled": }')).toThrow(/settings\.json: .*line 2, column 14/);
  });

  it.each([
    ['{"enabled": true,}', { enabled: true }],
    ['{"paths": ["src",]}', { paths: ['src'] }]
  ])('accepts trailing commas in %s', (document, settings) => {
    expect(parseSettingsJson(document)).toEqual(settings);
  });

  it('accepts one leading BOM', () => {
    expect(parseSettingsJson('\uFEFF{"editor.fontSize": 16}')).toEqual({ 'editor.fontSize': 16 });
  });

  it('rejects a second leading BOM', () => {
    expect(() => parseSettingsJson('\uFEFF\uFEFF{}')).toThrow('line 1, column 2');
  });

  it.each(['null', '[]', 'true'])('rejects valid JSON with a non-object root: %s', document => {
    expect(() => parseSettingsJson(document)).toThrow(/settings\.json: Expected object/);
  });
});
