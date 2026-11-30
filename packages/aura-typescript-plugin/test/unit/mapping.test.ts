/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import ts from 'typescript/lib/tsserverlibrary.js';
import { createMapping } from '../../src/mapping.js';
import { createCompanion, fromCompanionSpan } from '../../src/projection.js';
import { controllerFile, controllerText, declarationsFile } from '../sessionHarness.js';

const companion = Option.getOrUndefined(
  createCompanion(ts, declarationsFile, 'test')(controllerFile, controllerText, '1')
);
assert(companion);
const mapping = createMapping([companion]);
const copied = { start: companion.generatedStart + 5, length: 3 };

describe('strict contiguous UTF-16 reverse mapping', () => {
  it.each([
    { start: 0, length: 0 },
    { start: companion.generatedStart - 1, length: 2 },
    { start: companion.text.length - 1, length: 1 },
    { start: companion.generatedStart, length: -1 },
    { start: companion.generatedStart, length: Number.NaN }
  ])('rejects synthetic, crossing or invalid spans without clamping: %o', span => {
    expect(Option.isNone(fromCompanionSpan(companion)(span))).toBe(true);
  });

  it('rejects the entire supplemental edit action if any edit cannot map', () => {
    expect(
      Option.isNone(
        mapping.codeAction({
          description: 'mixed edit',
          changes: [
            {
              fileName: companion.fileName,
              textChanges: [
                { span: copied, newText: 'good' },
                { span: { start: 0, length: 0 }, newText: 'bad' }
              ]
            }
          ]
        })
      )
    ).toBe(true);
    expect(
      Option.isNone(
        mapping.codeAction({
          description: 'private import',
          changes: [
            { fileName: companion.fileName, textChanges: [{ span: copied, newText: `import '${companion.fileName}'` }] }
          ]
        })
      )
    ).toBe(true);
  });

  it('maps nested JSDoc links, original file fields and all context spans', () => {
    const target = {
      fileName: companion.fileName,
      textSpan: copied,
      contextSpan: copied,
      originalFileName: companion.fileName,
      originalTextSpan: copied,
      originalContextSpan: copied
    };
    const link: ts.JSDocLinkDisplayPart = { kind: 'linkName', text: companion.fileName, target };
    const mapped = Option.getOrUndefined(mapping.displayParts([link]));
    expect(mapped).toEqual([
      {
        kind: 'linkName',
        text: controllerFile,
        target: {
          fileName: controllerFile,
          textSpan: { start: 5, length: 3 },
          contextSpan: { start: 5, length: 3 },
          originalFileName: controllerFile,
          originalTextSpan: { start: 5, length: 3 },
          originalContextSpan: { start: 5, length: 3 }
        }
      }
    ]);
  });
});
