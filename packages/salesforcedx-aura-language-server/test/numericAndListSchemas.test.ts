/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeValueRule } from '../src/attributeValueSchemas';
import { markupDiagnostics } from '../src/markupDiagnostics';
import standard from '../src/resources/aura-standard.json';
import system from '../src/resources/transformed-aura-system.json';

const html = getLanguageService();
const diagnostics = (tag: string, attribute: string, value: string) =>
  markupDiagnostics(html)(
    TextDocument.create(
      'memfs://host/Test.cmp',
      'aura',
      1,
      `<${tag} ${attribute}="${value}"${tag === 'lightning:layoutItem' && attribute.includes('DeviceSize') ? ' size="12"' : ''}/>`
    )
  );

describe('catalog numeric literals', () => {
  it('gives every numeric attribute a decoder except the incorrectly typed phone identifier', () => {
    const attributes = Object.entries({ ...standard, ...system }).flatMap(([tag, metadata]) =>
      metadata.attributes
        .filter(attribute => ['integer', 'decimal'].includes(attribute.type))
        .map(attribute => ({ tag, ...attribute }))
    );
    expect(attributes).toHaveLength(89);
    attributes.forEach(({ tag, name }) => {
      if (tag === 'lightning:formattedPhone' && name === 'value') {
        expect(diagnostics(tag, name, '+1 (800) 555-0123 ext 4')).toEqual([]);
      } else {
        expect(attributeValueRule(tag, name)).toBeDefined();
        expect(diagnostics(tag, name, 'corgi')).toHaveLength(1);
      }
    });
  });
  it.each(['0', '-1', '+6', '006', '-2147483648', '2147483647'])('accepts canonical Integer %s', value => {
    expect(diagnostics('aura:iteration', 'start', value)).toEqual([]);
  });
  it.each(['6.5', '6px', '1e2', 'NaN', 'Infinity', '0xff', '2147483648', '-2147483649', ' 6 '])(
    'rejects noncanonical Integer %s',
    value => {
      expect(diagnostics('aura:iteration', 'start', value)).toHaveLength(1);
    }
  );
  it.each(['0', '-1.25', '+.5', '1.', '1e-1000', '9.12345678901234567890123456789', '1e1000'])(
    'preserves Decimal precision/magnitude %s',
    value => {
      expect(diagnostics('ui:outputNumber', 'value', value)).toEqual([]);
    }
  );
  it.each(['1,000', '12px', 'NaN', 'Infinity', '0xff', '.', '--1'])('rejects nondecimal %s', value => {
    expect(diagnostics('ui:outputNumber', 'value', value)).toHaveLength(1);
  });
  it.each([
    ['lightning:layoutItem', 'size', '1', '0'],
    ['lightning:layoutItem', 'largeDeviceSize', '12', '13'],
    ['lightning:formattedNumber', 'minimumIntegerDigits', '21', '22'],
    ['lightning:formattedNumber', 'minimumSignificantDigits', '1', '0'],
    ['lightning:progressRing', 'value', '100', '101'],
    ['lightning:progressRing', 'value', '0', '-1'],
    ['lightning:formattedAddress', 'latitude', '-90', '-90.001'],
    ['lightning:formattedLocation', 'longitude', '180', '180.001'],
    ['lightning:inputLocation', 'latitude', '90', '91'],
    ['lightning:datatable', 'wrapTextMaxLines', '1', '0'],
    ['lightning:listView', 'rows', '50', '51'],
    ['lightning:slider', 'step', '0.1', '0']
  ])('%s.%s honors documented boundaries', (tag, attribute, valid, invalid) => {
    expect(diagnostics(tag, attribute, valid)).toEqual([]);
    expect(diagnostics(tag, attribute, invalid)).toHaveLength(1);
  });
  it('does not invent numeric completion values', () => {
    expect(attributeValueRule('lightning:layoutItem', 'size')?.values).toEqual([]);
    expect(attributeValueRule('lightning:layoutItem', 'size')?.documentation).not.toContain('Allowed values:');
  });
});

describe('documented list literals', () => {
  it.each([
    ['lightning:layoutItem', 'flexibility', 'auto, no-shrink'],
    ['lightning:inputRichText', 'disabledCategories', 'FORMAT_TEXT'],
    ['lightning:inputRichText', 'formats', "['font', 'size', 'bold', 'table', 'header', 'color']"],
    ['lightning:inputRichText', 'formats', '[&quot;bold&quot;, &quot;italic&quot;]'],
    ['lightning:inputName', 'fieldsToDisplay', "['firstName', 'lastName']"]
  ])('%s.%s accepts documented serialization', (tag, attribute, value) => {
    expect(diagnostics(tag, attribute, value)).toEqual([]);
    expect(diagnostics(tag, attribute, 'corgi')).toHaveLength(1);
  });
  it.each(['auto,,grow', 'auto,', "['auto', corgi]", "['auto'];alert(1)"])('rejects invalid list grammar %s', value =>
    expect(diagnostics('lightning:layoutItem', 'flexibility', value)).toHaveLength(1)
  );
});

describe('catalog Date literals', () => {
  it.each(['2024-02-29', '2024-02-29T12:30Z', '2024-02-29T12:30:45Z', '2024-02-29T12:30:45.123+05:30'])(
    'accepts canonical ISO date %s',
    value => expect(diagnostics('lightning:conversationNewMessage', 'timestamp', value)).toEqual([])
  );
  it.each(['2023-02-29', '2024-02-30', '2024-13-01', 'today', '2024-01-01T25:00Z'])('rejects invalid date %s', value =>
    expect(diagnostics('lightning:conversationAgentSend', 'timestamp', value)).toHaveLength(1)
  );
});

describe('conditional dynamic icon vocabulary', () => {
  it.each([
    ['eq', 'play', 'up'],
    ['score', 'negative', 'play'],
    ['strength', '-3', '4'],
    ['trend', 'up', 'positive']
  ])('validates options for %s independently of attribute order', (type, valid, invalid) => {
    [false, true].forEach(reverse => {
      const text = (option: string) =>
        reverse
          ? `<lightning:dynamicIcon option="${option}" type="${type}"/>`
          : `<lightning:dynamicIcon type="${type}" option="${option}"/>`;
      expect(markupDiagnostics(html)(TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text(valid)))).toEqual([]);
      expect(
        markupDiagnostics(html)(TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text(invalid)))
      ).toHaveLength(1);
    });
  });
  it.each(['ellie', 'waffle', '{!v.iconType}', '{#v.iconType}'])(
    'leaves unknown option vocabulary open for %s',
    type => {
      const text = `<lightning:dynamicIcon type="${type}" option="unmodeledOption"/>`;
      expect(markupDiagnostics(html)(TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text))).toEqual([]);
    }
  );
});
