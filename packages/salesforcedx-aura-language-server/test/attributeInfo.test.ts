/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { attributeMarkdown } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Schema from 'effect/Schema';
import { describe, expect, it } from 'vitest';
import { AttributeInfoSchema, decodeAttributeInfo, tagDocumentation } from '../src/attributeInfo';

describe('Aura attribute ingestion and markdown', () => {
  it.each([{}, { name: '' }, { name: 'value', type: 2 }, { name: 'value', documentation: false }])(
    'rejects malformed attributes %j',
    raw => expect(() => decodeAttributeInfo(raw)).toThrow()
  );

  it.each([undefined, '', null])('normalizes absent text %j without JSON placeholders', text => {
    const attribute = decodeAttributeInfo({ name: 'value', type: text, documentation: text });
    expect(Schema.encodeSync(Schema.fromJsonString(AttributeInfoSchema))(attribute)).toBe('{"name":"value"}');
    expect(Schema.is(AttributeInfoSchema)(attribute)).toBe(true);
    expect(attributeMarkdown(attribute)).toBe('* **value**');
  });

  it('retains exact whitespace and location metadata', () => {
    const raw = {
      name: 'value',
      type: ' ',
      documentation: ' \n doc ',
      location: {
        uri: 'file:///component.cmp',
        range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } }
      }
    };
    expect(decodeAttributeInfo(raw)).toEqual(raw);
    expect(attributeMarkdown(decodeAttributeInfo(raw))).toBe('* **value**: * *  \n doc ');
  });

  it.each([
    [{ name: 'value' }, '* **value**'],
    [{ name: 'value', documentation: 'hidden without type' }, '* **value**'],
    [{ name: 'value', type: 'String' }, '* **value**: *String*'],
    [{ name: 'value', type: 'String', documentation: 'Docs' }, '* **value**: *String* Docs']
  ])('formats %j without decoding in the renderer', (raw, expected) => {
    expect(attributeMarkdown(decodeAttributeInfo(raw))).toBe(expected);
  });

  it('rejects empty strings in the normalized contract', () => {
    expect(Schema.is(AttributeInfoSchema)({ name: 'value', type: '' })).toBe(false);
    expect(Schema.is(AttributeInfoSchema)({ name: 'value', documentation: '' })).toBe(false);
  });

  it('formats whole-tag documentation without manufacturing absent text', () => {
    expect(
      tagDocumentation({
        name: 'c:example',
        namespace: 'c',
        type: 'CUSTOM',
        lwc: false,
        attributes: [{ name: 'value' }]
      })
    ).toBe('### Attributes\n\n* **value**');
  });
});
