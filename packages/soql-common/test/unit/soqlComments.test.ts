/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { parseHeaderComments } from '../../src/soqlComments';

describe('parseHeaderComments', () => {
  it('extracts and pads leading comments while preserving source locations', () => {
    const source = '// Account search\n\n  // Active accounts only\nSELECT Id\nFROM Account';

    expect(parseHeaderComments(source)).toEqual({
      originalSoqlText: source,
      headerComments: '// Account search\n\n  // Active accounts only\n',
      commentLineCount: 3,
      headerPaddedSoqlText: '                 \n\n                         \nSELECT Id\nFROM Account',
      soqlText: 'SELECT Id\nFROM Account'
    });
  });

  it('leaves inline comments in the query body', () => {
    const source = 'SELECT Id // not a header comment\nFROM Account';

    expect(parseHeaderComments(source)).toEqual({
      originalSoqlText: source,
      headerComments: '',
      commentLineCount: 0,
      headerPaddedSoqlText: source,
      soqlText: source
    });
  });
});
