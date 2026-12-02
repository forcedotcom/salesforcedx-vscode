/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { markupDiagnostics, auraAttributeValues } from '../src/markupDiagnostics';
import { cssInMarkup } from '../src/cssInMarkup';
import { decodeMarkupSettings } from '../src/markupSettings';

const html = getLanguageService();
const doc = (text: string) => TextDocument.create('memfs://host/components/Test/Test.cmp', 'aura', 1, text);

describe('Aura literal validation', () => {
  it('ignores malformed native setting types and preserves unmodeled formatter options', () =>
    Effect.runPromise(
      decodeMarkupSettings([{ enable: 'false', wrapAttributes: 'force', customNativeOption: 42 }, 'false', {}]).pipe(
        Effect.tap(settings =>
          Effect.sync(() =>
            expect(settings).toEqual({
              format: { enable: 'false', wrapAttributes: 'force', customNativeOption: 42 },
              formatEnabled: true,
              cssEnabled: true
            })
          )
        )
      )
    ));
  it.each(['COMPONENT', 'component', 'Application', 'VALUE', 'value'])('accepts runtime event type %s', type => {
    expect(markupDiagnostics(html)(doc(`<aura:event type="${type}"/>`))).toEqual([]);
  });

  it.each([
    '<aura:event type="&#67;OMPONENT"/>',
    '<aura:event type="&#x43;OMPONENT"/>',
    '<aura:event type="&#118;Alue"/>',
    '<lightning:formattedNumber style="currenc&#121;"/>'
  ])('validates XML-decoded enum values: %s', text => {
    expect(markupDiagnostics(html)(doc(text))).toEqual([]);
  });

  it.each([
    ['&#70;OO', 'FOO'],
    ['&lt;&gt;&amp;&quot;&apos;', '<>&"\''],
    ['&copy;', '&copy;']
  ])('keeps raw ranges and decoded messages for invalid XML enum %s', (rawValue, decodedValue) => {
    const text = `😀<aura:event type="${rawValue}"/>`;
    const document = doc(text);
    expect(markupDiagnostics(html)(document)).toMatchObject([
      {
        message: `Invalid type value '${decodedValue}'. Expected COMPONENT, APPLICATION, VALUE.`,
        range: {
          start: document.positionAt(text.indexOf(rawValue)),
          end: document.positionAt(text.indexOf(rawValue) + rawValue.length)
        }
      }
    ]);
  });

  it.each([
    '<aura:event type="',
    '<aura:event type="FOO',
    '<aura:event type=""/>',
    '<aura:event type="{!v.type}"/>',
    '<aura:event type=FOO/>'
  ])('does not diagnose incomplete, empty or dynamic values: %s', text => {
    expect(markupDiagnostics(html)(doc(text))).toEqual([]);
  });

  it('uses the same public number styles for validation and completion, with exact case', () => {
    const values = auraAttributeValues('lightning:formattedNumber', 'style').map(item => item.name);
    expect(values).toEqual(['decimal', 'currency', 'percent', 'percent-fixed']);
    values.forEach(value =>
      expect(markupDiagnostics(html)(doc(`<lightning:formattedNumber style="${value}"/>`))).toEqual([])
    );
    expect(markupDiagnostics(html)(doc('<lightning:formattedNumber style="Currency"/>'))).toMatchObject([
      { source: 'Aura', code: 'aura-formatted-number-style', severity: 1 }
    ]);
    expect(markupDiagnostics(html)(doc('<div type="FOO"/><aura:component type="FOO"/>'))).toEqual([]);
  });

  it('scans large markup without a recursive token stack', () => {
    const text = `<aura:component>${'<div class="row"/>'.repeat(10_000)}<lightning:formattedNumber style="wrong"/></aura:component>`;
    expect(markupDiagnostics(html)(doc(text))).toHaveLength(1);
  });
});

describe('native CSS within Aura markup', () => {
  it.each([
    '<div style="color: red; width: 2px"/>',
    '<style>div { color: red; }</style>',
    '<lightning:formattedNumber style="currency"/>',
    '<c:Card style="anything"/>',
    '<unknown-element style="anything"/>',
    '<aura:html style="anything"/>',
    '<div style="color: {!v.color}"/>',
    '<div style="color: {#v.color}"/>',
    '<div style="color: &quot;red&quot;"/>',
    '<div style="color: red',
    '<div style=""/>',
    '<div style=" "/>',
    '<div style="color:',
    '<div style="color'
  ])('does not produce false positives: %s', text => {
    expect(cssInMarkup(html)(doc(text))).toEqual([]);
  });

  it.each(['color:', 'color', 'color: red; width:'])(
    'reports missing declaration content at the raw literal end: %s',
    value => {
      const text = `😀\r\n<div style='${value}'/>`;
      const document = doc(text);
      const end = text.indexOf(value) + value.length;
      expect(cssInMarkup(html)(document)).toMatchObject([
        {
          source: 'Aura CSS',
          severity: 1,
          range: { start: document.positionAt(end), end: document.positionAt(end) }
        }
      ]);
      expect(cssInMarkup(html)(doc('<div style="color: red; width: 2px"/>'))).toEqual([]);
    }
  );

  it('maps only CSS diagnostic offsets inside the literal, preserving original URI coordinates', () => {
    const text = '😀<div style="color red;"/>';
    const document = doc(text);
    const diagnostics = cssInMarkup(html)(document);
    expect(diagnostics).toMatchObject([
      {
        source: 'Aura CSS',
        code: 'css-colonexpected',
        range: { start: document.positionAt(text.indexOf('red;')), end: document.positionAt(text.indexOf('red;') + 3) }
      }
    ]);
    expect(diagnostics[0]).not.toHaveProperty('uri');
  });
});
