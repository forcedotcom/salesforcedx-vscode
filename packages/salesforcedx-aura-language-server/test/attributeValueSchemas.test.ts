/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isString } from 'effect/Predicate';
import * as AST from 'effect/SchemaAST';
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeEnums, attributeEnum } from '../src/attributeValueSchemas';
import { auraAttributeValues, markupDiagnostics } from '../src/markupDiagnostics';
import standard from '../src/resources/aura-standard.json';
import system from '../src/resources/transformed-aura-system.json';

const catalogs = { ...standard, ...system };
const html = getLanguageService();
const document = (text: string) => TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text);

// These properties mention finite-looking choices but are not closed scalar strings.
// Targets deliberately remain open: HTML also accepts a user-defined browsing-context name.
// Access grammar: https://github.com/forcedotcom/aura/blob/master/aura-impl/src/main/java/org/auraframework/impl/DefinitionAccessImpl.java
const exclusions = new Map([
  ...['application', 'attribute', 'component', 'event', 'interface', 'method'].map(
    name =>
      [
        `aura:${name}.access`,
        'Composite grammar includes scope/authentication lists and static method references; defaults depend on namespace. See Aura DefinitionAccessImpl.'
      ] as const
  ),
  ...['button', 'buttonIcon'].flatMap(name =>
    ['ariaAtomic', 'ariaExpanded'].map(
      attribute =>
        [
          `lightning:${name}.${attribute}`,
          'Boolean-valued ARIA attribute; boolean lexical validation is outside this string-enum audit.'
        ] as const
    )
  ),
  [
    'forceChatter:fullFeed.type',
    'The catalog says include; service-dependent feed strategies are not proven exhaustive.'
  ],
  ['forceChatter:feed.type', 'The catalog says include; service-dependent feed strategies are not proven exhaustive.'],
  ['forceChatter:feed.feedDesign', 'The catalog says include; the published list is not proven exhaustive.'],
  [
    'lightning:avatar.variant',
    'The word empty is ambiguous between absence and a literal; retain documentation until runtime semantics are verified.'
  ],
  ['lightning:dynamicIcon.option', 'Conditional on icon type; no exhaustive options for ellie or waffle.'],
  ['clients:hasItemContext.mode', 'Read-only framework-provided context, not a configurable markup enum.'],
  ['clients:hasItemContext.source', 'Read-only framework-provided context, not a configurable markup enum.'],
  ['lightningcommunity:deflectionSignal.sourceType', 'Mentions supported types but never enumerates them.'],
  ['force:navigateToSObject.slideDevName', 'Only the default slides are listed, not an exhaustive set.'],
  ['lightning:combobox.dropdownAlignment', 'Documents selected alignments but does not establish an exhaustive set.'],
  [
    'lightning:messageChannel.scope',
    'APPLICATION is documented but active-area behavior has no proven literal spelling.'
  ],
  ['lightning:inputRichText.formats', 'Array of formats with computed defaults; not a closed scalar.'],
  ['lightning:inputRichText.disabledCategories', 'Comma-separated categories, not a closed scalar.'],
  ['forceCommunity:routeLink.routeInput', 'Object of dynamic parameters, not a scalar.'],
  [
    'lightning:flexipageRegionInfo.width',
    'Framework-provided information, not configurable; published capitalization differs.'
  ],
  ['force:canvasApp.scrolling', 'No exhaustive Aura-specific list; do not import Visualforce scrolling values.'],
  ['aura:attribute.type', 'Accepts custom Apex, collection and component types, not a closed scalar.'],
  ['ui:actionMenuItem.type', 'Also accepts arbitrary namespaced component descriptors.'],
  ['ui:menuItem.type', 'Also accepts arbitrary namespaced component descriptors.'],
  ['ui:radioMenuItem.type', 'Also accepts arbitrary namespaced component descriptors.'],
  ['ui:checkboxMenuItem.type', 'Also accepts arbitrary namespaced component descriptors.'],
  ['lightning:layoutItem.flexibility', 'Comma-separated combinations, not a scalar enum.'],
  ['lightning:inputName.fieldsToDisplay', 'Array of field names, not a scalar enum.'],
  ['lightning:availableForFlowScreens.availableActions', 'Read-only action array, not a scalar enum.'],
  ['lightning:formattedNumber.currencyCode', 'Open external ISO 4217 vocabulary; catalog values are examples.'],
  ['lightning:formattedNumber.maximumSignificantDigits', 'Numeric range, not a string enum.'],
  ['lightning:formattedNumber.minimumIntegerDigits', 'Numeric range, not a string enum.'],
  ['lightning:formattedNumber.minimumSignificantDigits', 'Numeric range, not a string enum.'],
  ['ui:outputURL.target', 'HTML target also supports arbitrary window names.'],
  ['lightning:formattedUrl.target', 'HTML target also supports arbitrary window names.'],
  ['aura:dependency.type', 'Comma-separated resource types and wildcard; most-common list is explicitly open.']
]);

describe('curated Aura attribute schemas', () => {
  it('classifies closed-set prose independently of the schema registry', () => {
    const candidates = Object.entries(catalogs).flatMap(([tag, metadata]) =>
      metadata.attributes
        .filter(
          attribute =>
            isString(attribute.description) &&
            /(?:valid|allowed|possible|accepted|available|supported) (?:values|variants?|sizes|types|options|actions)|options (?:include|are|available)|alignment options|choose between|can be '[^']+'|mode in which.*:|supports x-small|only dashboard|only valid type|\(RECORD or GLOBAL\)|Other field values include/i.test(
              attribute.description
            )
        )
        .map(attribute => `${tag}.${attribute.name}`)
    );
    const modeled = new Set(attributeEnums.map(rule => `${rule.tag}.${rule.attribute}`));
    expect(candidates.filter(key => !modeled.has(key) && !exclusions.has(key))).toEqual([]);
    expect(candidates).toHaveLength(128);
    expect(modeled.size).toBe(98);
    expect(exclusions.size).toBe(41);
    const catalogKeys = new Set(
      Object.entries(catalogs).flatMap(([tag, metadata]) =>
        metadata.attributes.map(attribute => `${tag}.${attribute.name}`)
      )
    );
    expect([...exclusions.keys()].filter(key => !catalogKeys.has(key))).toEqual([]);
    expect([...exclusions.keys()].filter(key => modeled.has(key))).toEqual([]);
    expect(attributeEnum('lightning:icon', 'size')).toBeDefined();
    expect(new Set(attributeEnums.map(rule => `${rule.tag}.${rule.attribute}`)).size).toBe(attributeEnums.length);
    expect(Object.keys(standard)).toHaveLength(265);
    expect(Object.values(standard).reduce((count, tag) => count + tag.attributes.length, 0)).toBe(1499);
    expect(Object.keys(system)).toHaveLength(11);
    expect(Object.values(system).reduce((count, tag) => count + tag.attributes.length, 0)).toBe(54);
    ['lightning:input.type', 'lightning:slider.type', 'forceChatter:publisher.context'].forEach(key =>
      expect(modeled.has(key)).toBe(true)
    );
  });

  it.each(attributeEnums.map(rule => [`${rule.tag}.${rule.attribute}`, rule] as const))(
    '%s: literals drive validation, completion, documentation and defaults',
    (_key, rule) => {
      const metadata = Object.entries(catalogs).find(([tag]) => tag === rule.tag)?.[1];
      expect(metadata?.attributes.some(attribute => attribute.name === rule.attribute)).toBe(true);
      expect(auraAttributeValues(rule.tag, rule.attribute).map(value => value.name)).toEqual(rule.values);
      expect(rule.documentation.match(/Allowed values:/g)).toHaveLength(1);
      rule.values.forEach(value => {
        expect(rule.isValid(value)).toBe(true);
        expect(rule.documentation).toContain(`\`${value}\``);
        expect(markupDiagnostics(html)(document(`<${rule.tag} ${rule.attribute}="${value}"/>`))).toEqual([]);
      });
      Option.map(AST.getDefaultAnnotation(rule.schema.ast), value => {
        expect(rule.isValid(value)).toBe(true);
        expect(rule.documentation).toContain(`Default: \`${String(value)}\`.`);
      });
      const text = `😀\r\n<${rule.tag} ${rule.attribute}='invalidEnumValue'/>`;
      const doc = document(text);
      expect(markupDiagnostics(html)(doc)).toMatchObject([
        {
          range: {
            start: doc.positionAt(text.indexOf('invalidEnumValue')),
            end: doc.positionAt(text.indexOf('invalidEnumValue') + 'invalidEnumValue'.length)
          },
          source: 'Aura',
          severity: 1
        }
      ]);
      expect(rule.isValid('invalidEnumValue')).toBe(false);
    }
  );

  it.each(['&#115;mall', '&#x73;mall', 'small', 'medium', 'xx-small', 'x-small', 'large'])(
    'accepts icon size %s',
    value => {
      expect(markupDiagnostics(html)(document(`<lightning:icon size="${value}"/>`))).toEqual([]);
    }
  );

  it.each([
    '<lightning:icon size="',
    '<lightning:icon size="massive',
    '<lightning:icon size=""/>',
    '<lightning:icon size=massive/>',
    '<lightning:icon size="{!v.size}"/>'
  ])('leaves unfinished and dynamic values alone: %s', text => {
    expect(markupDiagnostics(html)(document(text))).toEqual([]);
  });

  it('does not conflate same-named properties or trim/case-fold closed literals', () => {
    expect(markupDiagnostics(html)(document('<ui:inputText size="90"/><c:Card size="massive"/>'))).toEqual([]);
    expect(
      markupDiagnostics(html)(document('<lightning:icon size=" small "/><lightning:icon size="Small"/>'))
    ).toHaveLength(2);
    expect(
      markupDiagnostics(html)(document('<lightning:icon size="xx-small"/><lightning:spinner size="xx-small"/>'))
    ).toHaveLength(1);
  });

  it('retains official Aura values missing from the bundled snapshot and preserves case-sensitive APIs', () => {
    expect(
      markupDiagnostics(html)(
        document(
          '<lightning:buttonMenu iconSize="small"/><lightning:formattedDateTime month="numeric"/><lightning:helptext iconVariant="bare"/>'
        )
      )
    ).toEqual([]);
    expect(
      markupDiagnostics(html)(
        document(
          '<forceChatter:publisher context="RECORD"/><force:recordData mode="VIEW" layoutType="FULL"/><lightning:recordForm layoutType="Full"/>'
        )
      )
    ).toEqual([]);
    expect(
      markupDiagnostics(html)(
        document(
          '<forceChatter:publisher context="record"/><force:recordData mode="view"/><lightning:recordForm layoutType="FULL"/>'
        )
      )
    ).toHaveLength(3);
  });

  it('does not mistake composite/open/collection grammars for scalar enums', () => {
    expect(
      markupDiagnostics(html)(
        document(
          '<aura:component access="global,AUTHENTICATED"/><aura:method access="SomeClass.someMethod"/><ui:menuItem type="custom:menuItem"/><lightning:formattedUrl target="namedWindow"/><lightning:layoutItem flexibility="auto,no-shrink"/><lightning:dynamicIcon type="strength" option="-3"/>'
        )
      )
    ).toEqual([]);
    expect(attributeEnum('lightning:inputField', 'variant')?.documentation).not.toContain('Default:');
    expect(attributeEnum('lightning:slider', 'size')?.documentation).not.toContain('Default:');
    expect(attributeEnum('lightning:recordForm', 'mode')?.documentation).not.toContain('Default:');
  });
});
