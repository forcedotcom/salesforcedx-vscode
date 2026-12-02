/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeValueRule } from '../src/attributeValueSchemas';
import { auraAttributeValues, markupDiagnostics } from '../src/markupDiagnostics';
import standard from '../src/resources/aura-standard.json';
import system from '../src/resources/transformed-aura-system.json';
import { catalogExampleContext } from './catalogExampleContext';

const html = getLanguageService();
const document = (text: string) => TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text);

describe('Aura access grammar', () => {
  it.each(['application', 'component', 'event', 'interface', 'method', 'attribute'])(
    'rejects unknown access on aura:%s with exact UTF-16 source range',
    name => {
      const text = `😀\r\n<aura:${name} access="corgi"/>`;
      const doc = document(text);
      expect(markupDiagnostics(html)(doc)).toMatchObject([
        {
          range: { start: doc.positionAt(text.indexOf('corgi')), end: doc.positionAt(text.indexOf('corgi') + 5) },
          source: 'Aura',
          severity: 1
        }
      ]);
      expect(markupDiagnostics(html)(document(`<aura:${name} access="public"/>`))).toEqual([]);
    }
  );
  it.each([
    'public',
    'GLOBAL',
    'internal',
    'privileged',
    'authenticated',
    'UNAUTHENTICATED',
    ' global , Authenticated ',
    'PUBLIC,public',
    'authenticated,AUTHENTICATED',
    'org.auraframework.impl.test.util.TestAccessMethods.allowGlobal',
    'AUTHENTICATED,org.auraframework.impl.test.util.TestAccessMethods.allowGlobal'
  ])('accepts access syntax %s', value => {
    expect(markupDiagnostics(html)(document(`<aura:application access="${value}"/>`))).toEqual([]);
  });
  it.each([
    'public,corgi',
    'public,global',
    'authenticated,unauthenticated',
    ',public',
    'public,',
    'public,,authenticated',
    'SomeClass.',
    '.allowGlobal',
    'java://SomeClass.allowGlobal',
    'SomeClass.allowGlobal()',
    'public,SomeClass.allowGlobal',
    'A.method,B.method'
  ])('rejects invalid access %s', value => {
    expect(markupDiagnostics(html)(document(`<aura:application access="${value}"/>`))).toHaveLength(1);
  });
  it('preserves valid nested interface attributes and rejects the reported invalid access', () => {
    const text =
      '<aura:interface description="An entry with display name"><aura:attribute name="name" type="String" access="public" default="Fictional contact"/></aura:interface>';
    expect(markupDiagnostics(html)(document(text))).toEqual([]);
    expect(markupDiagnostics(html)(document(text.replace('access="public"', 'access="corgi"')))).toHaveLength(1);
  });
  it.each(['attribute', 'event', 'method'])('preserves framework private scope on aura:%s', name => {
    expect(markupDiagnostics(html)(document(`<aura:${name} access="Private"/>`))).toEqual([]);
    expect(markupDiagnostics(html)(document(`<aura:${name} access="authenticated"/>`))).toHaveLength(1);
    expect(auraAttributeValues(`aura:${name}`, 'access').map(value => value.name)).toContain('private');
    expect(auraAttributeValues(`aura:${name}`, 'access').map(value => value.name)).not.toContain('authenticated');
  });
  it.each(['application', 'component', 'interface'])('rejects private scope on aura:%s', name => {
    expect(markupDiagnostics(html)(document(`<aura:${name} access="private"/>`))).toHaveLength(1);
    expect(auraAttributeValues(`aura:${name}`, 'access').map(value => value.name)).not.toContain('private');
  });
  it.each(['component', 'interface'])('rejects authentication on aura:%s', name => {
    expect(markupDiagnostics(html)(document(`<aura:${name} access="global,authenticated"/>`))).toHaveLength(1);
  });
  it('preserves Java binary class references including nested classes', () => {
    expect(markupDiagnostics(html)(document('<aura:attribute access="example.Outer$Inner.allowGlobal"/>'))).toEqual([]);
  });
  it('derives completion and hover from access schemas without inventing a default', () => {
    const rule = attributeValueRule('aura:attribute', 'access');
    expect(rule).toBeDefined();
    expect(auraAttributeValues('aura:attribute', 'access').map(value => value.name)).toEqual(rule?.values);
    expect(rule?.documentation).toContain('comma');
    expect(rule?.documentation).toContain('static');
    expect(rule?.documentation).not.toContain('Default:');
    rule?.values.forEach(value => expect(rule.documentation).toContain(`\`${value}\``));
  });
});

describe('catalog-declared Aura boolean attributes', () => {
  const booleans = Object.entries({ ...standard, ...system }).flatMap(([tag, info]) =>
    info.attributes
      .filter(attribute => attribute.type.toLowerCase() === 'boolean')
      .filter(
        attribute =>
          tag !== 'lightning:dualListbox' ||
          !['messageWhenRangeOverflow', 'messageWhenRangeUnderflow', 'messageWhenValueMissing'].includes(attribute.name)
      )
      .map(attribute => ({ tag, attribute: attribute.name }))
  );
  it('covers every declared scalar boolean, including system metadata', () => {
    expect(booleans).toHaveLength(191);
    booleans.forEach(({ tag, attribute }) => {
      const rule = attributeValueRule(tag, attribute);
      expect(rule).toBeDefined();
      expect(auraAttributeValues(tag, attribute).map(value => value.name)).toEqual(['true', 'false']);
      expect(rule?.documentation).toContain('Allowed values: `true`, `false`.');
      ['true', 'false', 'TRUE', 'False', 'tru&#101;'].forEach(value =>
        expect(
          markupDiagnostics(html)(
            document(`<${tag} ${attribute}="${value}" ${catalogExampleContext(tag, attribute, value)}/>`)
          )
        ).toEqual([])
      );
      expect(
        markupDiagnostics(html)(document(`<${tag} ${attribute}="6" ${catalogExampleContext(tag, attribute, '6')}/>`))
      ).toHaveLength(1);
    });
  });
  it.each([
    '<lightning:layout multipleRows="6"/>',
    '<lightning:button disabled="corgi"/>',
    '<aura:component abstract="6"/>'
  ])('diagnoses invalid boolean literals: %s', text => {
    const doc = document(`😀\r\n${text}`);
    const value = text.includes('corgi') ? 'corgi' : '6';
    const start = doc.getText().indexOf(value);
    expect(markupDiagnostics(html)(doc)).toMatchObject([
      {
        range: { start: doc.positionAt(start), end: doc.positionAt(start + value.length) },
        source: 'Aura',
        severity: 1
      }
    ]);
  });
  it.each(['1', '0', 'yes', 'no', ' true ', 'tru&#120;'])(
    'rejects noncanonical boolean %s rather than coercing to false',
    value => {
      expect(markupDiagnostics(html)(document(`<lightning:layout multipleRows="${value}"/>`))).toHaveLength(1);
    }
  );
  it.each([
    '<lightning:layout multipleRows="{!v.wrapRows}"/>',
    '<lightning:layout multipleRows=""/>',
    '<lightning:layout multipleRows="6',
    '<lightning:layout multipleRows=6/>',
    '<aura:attribute access="{!v.access}"/>',
    '<aura:attribute access=""/>',
    '<aura:attribute access="corgi',
    '<lightning:input maxlength="6"/><aura:attribute type="MyApexType"/><div hidden="6"/>'
  ])('leaves open/dynamic/incomplete values alone: %s', text => {
    expect(markupDiagnostics(html)(document(text))).toEqual([]);
  });
});
