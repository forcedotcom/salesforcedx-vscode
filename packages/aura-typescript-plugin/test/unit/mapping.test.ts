/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import ts from 'typescript/lib/tsserverlibrary.js';
import { createSourceMapping, uniqueSpans } from '../../src/mapping.js';
import { createAuraVirtualFile, toSourceSpan } from '../../src/createAuraVirtualFile.js';
import { controllerFile, controllerText, declarationsFile } from '../sessionHarness.js';

const virtualFile = Option.getOrUndefined(
  createAuraVirtualFile(ts, declarationsFile, 'test')(controllerFile, controllerText, '1')
);
assert(virtualFile);
const mapping = createSourceMapping([virtualFile]);
const copied = { start: virtualFile.generatedStart + 5, length: 3 };

describe('strict contiguous UTF-16 reverse mapping', () => {
  it('deduplicates file spans without changing first occurrence order or metadata', () => {
    const first = { fileName: 'first.js', textSpan: { start: 1, length: 2 }, marker: 'first' };
    const otherFile = { ...first, fileName: 'second.js' };
    const otherStart = { ...first, textSpan: { start: 2, length: 2 } };
    const otherLength = { ...first, textSpan: { start: 1, length: 3 } };
    expect(uniqueSpans([first, otherFile, { ...first, marker: 'duplicate' }, otherStart, otherLength])).toEqual([
      first,
      otherFile,
      otherStart,
      otherLength
    ]);
  });

  it.each([
    { start: 0, length: 0 },
    { start: virtualFile.generatedStart - 1, length: 2 },
    { start: virtualFile.text.length - 1, length: 1 },
    { start: virtualFile.generatedStart, length: -1 },
    { start: virtualFile.generatedStart, length: Number.NaN }
  ])('rejects synthetic, crossing or invalid spans without clamping: %o', span => {
    expect(Option.isNone(toSourceSpan(virtualFile)(span))).toBe(true);
  });

  it('rejects the entire supplemental edit action if any edit cannot map', () => {
    expect(
      Option.isNone(
        mapping.codeAction({
          description: 'mixed edit',
          changes: [
            {
              fileName: virtualFile.fileName,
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
            {
              fileName: virtualFile.fileName,
              textChanges: [{ span: copied, newText: `import '${virtualFile.fileName}'` }]
            }
          ]
        })
      )
    ).toBe(true);
  });

  it('maps nested JSDoc links, original file fields and all context spans', () => {
    const target = {
      fileName: virtualFile.fileName,
      textSpan: copied,
      contextSpan: copied,
      originalFileName: virtualFile.fileName,
      originalTextSpan: copied,
      originalContextSpan: copied
    };
    const link: ts.JSDocLinkDisplayPart = { kind: 'linkName', text: virtualFile.fileName, target };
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
