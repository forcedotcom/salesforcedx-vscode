/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isUndefined } from 'effect/Predicate';
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeValueRule } from '../src/attributeValueSchemas';
import { markupDiagnostics } from '../src/markupDiagnostics';
import { catalogExampleContext } from './catalogExampleContext';
import audit from './fixtures/attributeCatalogAudit.json';

const html = getLanguageService();
const familyExamples = new Map([
  ['open-icon-descriptor', 'utility:info'],
  ['missing-constrained-icon-descriptor', 'utility:info'],
  ['record-id-format', '001000000000000AAA'],
  ['date-type-prose-conflict', '2024-02-29'],
  ['missing-iso-date-or-datetime-string', '2024-02-29'],
  ['missing-iso-date-string', '2024-02-29'],
  ['missing-time-string', '14:30'],
  ['missing-literal-or-descriptor-union', 'action'],
  ['missing-regex-pattern-syntax', '[a-z]+'],
  ['missing-file-extension-collection', '.pdf,.png'],
  ['open-file-type-pattern-list', 'image/*,.pdf'],
  ['structured-string-literal', '{}'],
  ['definition-reference', 'c:Component'],
  ['definition-reference-list', 'c:Interface'],
  ['definition-reference-string', 'c:Example'],
  ['open-standard-format', 'USD'],
  ['structured-or-polymorphic-value', '{}'],
  ['structured-object-conditional', '{}'],
  ['open-collection', '[]']
]);
const propertyExamples = new Map([
  ...['forceCommunity:waveDashboard.dashboardId', 'wave:waveDashboard.dashboardId'].map(
    key => [key, '0FK000000000000AAA'] as const
  ),
  ['lightning:map.center', '{location:{Latitude:0,Longitude:0}}'],
  ['lightning:map.mapMarkers', '[]'],
  ['lightning:avatar.fallbackIconName', 'standard:account'],
  ['aura:attribute.name', 'attributeName'],
  ['aura:method.name', 'methodName'],
  ['lightning:openFiles.recordIds', "['record-id']"],
  ['ui:inputSelect.options', '[]'],
  ['lightning:omniChannelStatusChanged.channels', '[]'],
  ['lightning:isUrlAddressable.pageReference', "{type:'standard__recordPage',attributes:{}}"],
  ['lightning:hasPageReference.pageReference', "{type:'standard__recordPage',attributes:{}}"],
  ...[
    'lightning:datatable.data',
    'lightning:treeGrid.data',
    'lightning:datatable.draftValues',
    'lightning:tree.items'
  ].map(key => [key, '[]'] as const),
  ...[
    'lightning:checkboxGroup.options',
    'lightning:dualListbox.options',
    'lightning:inputName.options',
    'lightning:combobox.options',
    'lightning:radioGroup.options',
    'lightning:inputAddress.countryOptions',
    'lightning:inputAddress.provinceOptions',
    'lightning:datatable.columns',
    'lightning:treeGrid.columns'
  ].map(key => [key, '[]'] as const)
]);
const examples = Object.entries(audit).flatMap(([family, review]) =>
  review.attributes.flatMap(([key]) => {
    const separator = key.lastIndexOf('.');
    const tag = key.slice(0, separator);
    const attribute = key.slice(separator + 1);
    const rule = attributeValueRule(tag, attribute);
    if (isUndefined(rule)) return [];
    const valid =
      rule.values[0] ??
      propertyExamples.get(key) ??
      familyExamples.get(family) ??
      (attribute === 'tabindex' ? '0' : '1');
    const invalid =
      key === 'aura:attribute.name'
        ? '9bad'
        : key === 'aura:method.name'
          ? 'get'
          : key === 'lightning:openFiles.recordIds'
            ? '[]'
            : family === 'missing-regex-pattern-syntax'
              ? '['
              : family.startsWith('definition-reference')
                ? 'bad descriptor!'
                : 'corgi';
    return [{ tag, attribute, key, valid, invalid }];
  })
);

describe('every schema-backed catalog attribute', () => {
  it('covers the independently reviewed catalog, not a handpicked subset of registry entries', () => {
    expect(examples).toHaveLength(483);
    expect(new Set(examples.map(example => example.key)).size).toBe(483);
  });
  it.each(examples)(
    '$key accepts its family example and diagnoses an invalid literal with raw UTF-16 ranges',
    ({ tag, attribute, valid, invalid }) => {
      const context = tag === 'lightning:layoutItem' && attribute.includes('DeviceSize') ? ' size="12"' : '';
      const accepted = TextDocument.create(
        'memfs://host/Test.cmp',
        'aura',
        1,
        `<${tag} ${attribute}="${valid}"${context} ${catalogExampleContext(tag, attribute, valid)}/>`
      );
      expect(markupDiagnostics(html)(accepted)).toEqual([]);
      const text = `😀\r\n<${tag} ${attribute}="${invalid}" ${catalogExampleContext(tag, attribute, invalid)}/>`;
      const rejected = TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text);
      const start = text.indexOf(`"${invalid}"`) + 1;
      expect(markupDiagnostics(html)(rejected)).toMatchObject([
        {
          source: 'Aura',
          severity: 1,
          range: { start: rejected.positionAt(start), end: rejected.positionAt(start + invalid.length) }
        }
      ]);
    }
  );
});
