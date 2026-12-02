/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNumber, isString } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { markupDiagnostics } from '../src/markupDiagnostics';
import { catalogExampleContext } from './catalogExampleContext';
import audit from './fixtures/attributeCatalogAudit.json';

const html = getLanguageService();
const diagnose = (text: string) =>
  markupDiagnostics(html)(TextDocument.create('memfs://host/Constraints.cmp', 'aura', 1, text));
const literal = (key: string, value: unknown) => {
  const separator = key.lastIndexOf('.');
  const tag = key.slice(0, separator);
  const attribute = key.slice(separator + 1);
  const encoded = (isString(value) ? value : JSON.stringify(value)).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const context = `${catalogExampleContext(tag, attribute, String(value))} ${attribute.includes('DeviceSize') ? 'size="12"' : ''} ${key === 'lightning:input.step' ? 'type="number"' : ''}`;
  return `<${tag} ${attribute}="${encoded}" ${context}/>`;
};

// Independent evidence drives these cases, never attributeValueRule/schema existence.
const evidence = Object.entries(audit).flatMap(([family, review]) =>
  Object.entries(review.evidence).flatMap(([key, constraints]) =>
    Object.entries(constraints).map(([kind, value]) => ({ id: `${key}:${kind}`, key, family, kind, value }))
  )
);
const numeric = evidence.flatMap(record => {
  if (!isNumber(record.value)) return [];
  if (record.kind === 'minimum')
    return [{ ...record, good: literal(record.key, record.value), bad: literal(record.key, record.value - 1) }];
  if (record.kind === 'maximum')
    return [{ ...record, good: literal(record.key, record.value), bad: literal(record.key, record.value + 1) }];
  if (record.kind === 'exclusiveMinimum')
    return [{ ...record, good: literal(record.key, record.value + 1), bad: literal(record.key, record.value) }];
  if (record.kind === 'minimumItems')
    return [{ ...record, good: literal(record.key, ['record-id']), bad: literal(record.key, []) }];
  return [];
});
const choices = evidence
  .filter(record => record.kind === 'values' && Array.isArray(record.value))
  .map(record => ({
    ...record,
    // The independent pinned snapshot is known to have PREVIOUS wrong. The current Aura action guide is explicit.
    values:
      record.key === 'lightning:availableForFlowScreens.availableActions'
        ? ['NEXT', 'BACK', 'PAUSE', 'RESUME', 'FINISH']
        : (record.value as readonly unknown[])
  }));
const defaults = evidence.filter(record => record.kind === 'default');
const groupedDefaults = evidence.filter(record => record.kind === 'defaults');
const categories = evidence
  .filter(record => record.kind === 'categories' && Array.isArray(record.value))
  .map(record => ({
    ...record,
    good: literal(record.key, `${String((record.value as readonly unknown[])[0])}:example`),
    bad: literal(record.key, record.key.includes('fallbackIconName') ? 'utility:example' : 'standard:example')
  }));
const formats = evidence
  .filter(record => record.kind === 'format' && record.family.startsWith('missing-iso-date'))
  .map(record => ({
    ...record,
    good: literal(record.key, '2024-02-29'),
    bad: literal(record.key, '2023-02-29')
  }));

const relationships = [
  {
    id: 'record-form-selector-presence',
    keys: ['lightning:recordForm.fields', 'lightning:recordForm.layoutType'],
    good: '<lightning:recordForm fields="Name"/>',
    bad: '<lightning:recordForm/>'
  },
  {
    id: 'input-length-order',
    keys: ['lightning:input.minlength', 'lightning:input.maxlength'],
    good: '<lightning:input minlength="2" maxlength="10"/>',
    bad: '<lightning:input minlength="10" maxlength="2"/>'
  },
  {
    id: 'textarea-length-order',
    keys: ['lightning:textarea.minlength', 'lightning:textarea.maxlength'],
    good: '<lightning:textarea minlength="2" maxlength="10"/>',
    bad: '<lightning:textarea minlength="10" maxlength="2"/>'
  },
  {
    id: 'selection-count-bound-order',
    keys: ['lightning:dualListbox.min', 'lightning:dualListbox.max'],
    good: '<lightning:dualListbox min="2" max="4"/>',
    bad: '<lightning:dualListbox min="4" max="2"/>'
  },
  ...['datatable', 'treeGrid'].map(name => ({
    id: `${name}-column-width-order`,
    keys: [`lightning:${name}.minColumnWidth`, `lightning:${name}.maxColumnWidth`],
    good: `<lightning:${name} minColumnWidth="50" maxColumnWidth="500"/>`,
    bad: `<lightning:${name} minColumnWidth="500" maxColumnWidth="100"/>`
  })),
  {
    id: 'input-date-order',
    keys: ['lightning:input.min', 'lightning:input.max'],
    good: '<lightning:input type="date" min="2026-01-01" max="2026-12-31"/>',
    bad: '<lightning:input type="date" min="2026-12-31" max="2026-01-01"/>'
  },
  {
    id: 'fraction-order-with-significant-precedence',
    keys: ['lightning:formattedNumber.minimumFractionDigits', 'lightning:formattedNumber.maximumFractionDigits'],
    good: '<lightning:formattedNumber minimumFractionDigits="4" maximumFractionDigits="2" maximumSignificantDigits="3"/>',
    bad: '<lightning:formattedNumber minimumFractionDigits="4" maximumFractionDigits="2"/>'
  },
  {
    id: 'button-variant-size',
    keys: ['lightning:buttonIcon.size'],
    good: '<lightning:buttonIcon variant="bare" size="large"/>',
    bad: '<lightning:buttonIcon variant="border" size="large"/>'
  },
  {
    id: 'layout-own-set-presence',
    keys: [
      'lightning:layoutItem.size',
      'lightning:layoutItem.smallDeviceSize',
      'lightning:layoutItem.mediumDeviceSize',
      'lightning:layoutItem.largeDeviceSize'
    ],
    good: '<lightning:layoutItem smallDeviceSize="4"><aura:set attribute="size" value="12"/></lightning:layoutItem>',
    bad: '<lightning:layoutItem smallDeviceSize="4"/>'
  },
  ...['wave:waveDashboard', 'forceCommunity:waveDashboard'].map(tag => ({
    id: `${tag}-selector-exclusivity`,
    keys: [`${tag}.developerName`, `${tag}.dashboardId`],
    good: `<${tag} dashboardId="0FK000000000000AAA"/>`,
    bad: `<${tag} dashboardId="0FK000000000000AAA" developerName="Dashboard"/>`
  })),
  ...['combobox', 'radioGroup', 'checkboxGroup', 'dualListbox'].map(name => ({
    id: `${name}-option-membership`,
    keys: [
      `lightning:${name}.value`,
      ...(name === 'dualListbox' ? ['lightning:dualListbox.values', 'lightning:dualListbox.requiredOptions'] : [])
    ],
    good: `<lightning:${name} options="[{label:'A',value:'a'}]" value="${['combobox', 'radioGroup'].includes(name) ? 'a' : "['a']"}"/>`,
    bad: `<lightning:${name} options="[{label:'A',value:'a'}]" value="${['combobox', 'radioGroup'].includes(name) ? 'bogus' : "['bogus']"}"/>`
  }))
];
const scopedReferences = [
  {
    id: 'progress-step-reference',
    keys: ['lightning:progressIndicator.currentStep'],
    good: '<lightning:progressIndicator currentStep="one"><lightning:progressStep value="one"/></lightning:progressIndicator>',
    bad: '<lightning:progressIndicator currentStep="missing"><lightning:progressStep value="one"/></lightning:progressIndicator>'
  },
  {
    id: 'tab-reference',
    keys: ['lightning:tabset.selectedTabId'],
    good: '<lightning:tabset selectedTabId="one"><lightning:tab id="one"/></lightning:tabset>',
    bad: '<lightning:tabset selectedTabId="missing"><lightning:tab id="one"/></lightning:tabset>'
  },
  {
    id: 'accordion-reference',
    keys: ['lightning:accordion.activeSectionName'],
    good: '<lightning:accordion activeSectionName="one"><lightning:accordionSection name="one"/></lightning:accordion>',
    bad: '<lightning:accordion activeSectionName="missing"><lightning:accordionSection name="one"/></lightning:accordion>'
  },
  {
    id: 'navigation-reference',
    keys: ['lightning:verticalNavigation.selectedItem'],
    good: '<lightning:verticalNavigation selectedItem="one"><lightning:verticalNavigationSection><lightning:verticalNavigationItem name="one"/></lightning:verticalNavigationSection></lightning:verticalNavigation>',
    bad: '<lightning:verticalNavigation selectedItem="missing"><lightning:verticalNavigationSection><lightning:verticalNavigationItem name="one"/></lightning:verticalNavigationSection></lightning:verticalNavigation>'
  },
  {
    id: 'tree-item-reference',
    keys: ['lightning:tree.selectedItem'],
    good: '<lightning:tree selectedItem="one" items="[{label:\'One\',name:\'one\'}]"/>',
    bad: '<lightning:tree selectedItem="missing" items="[{label:\'One\',name:\'one\'}]"/>'
  }
];
const requirements = [
  {
    id: 'toast-template-placeholders',
    keys: ['force:showToast.messageTemplate'],
    good: '<force:showToast messageTemplate="Hello {0}" messageTemplateData="[\'World\']"/>',
    bad: '<force:showToast messageTemplate="Hello {0}"/>'
  },
  {
    id: 'draft-alternative-text',
    keys: ['lightning:buttonMenu.draftAlternativeText', 'lightning:menuItem.draftAlternativeText'],
    good: '<lightning:buttonMenu isDraft="true" draftAlternativeText="Draft"/>',
    bad: '<lightning:buttonMenu isDraft="true"/>'
  },
  {
    id: 'analytics-event-arguments',
    keys: ['forceCommunity:analyticsInteraction.eventAction', 'forceCommunity:analyticsInteraction.eventCategory'],
    good: '<forceCommunity:analyticsInteraction hitType="event" eventAction="action" eventCategory="category"/>',
    bad: '<forceCommunity:analyticsInteraction hitType="event"/>'
  },
  {
    id: 'analytics-social-arguments',
    keys: [
      'forceCommunity:analyticsInteraction.socialAction',
      'forceCommunity:analyticsInteraction.socialNetwork',
      'forceCommunity:analyticsInteraction.socialTarget'
    ],
    good: '<forceCommunity:analyticsInteraction hitType="social" socialAction="action" socialNetwork="network" socialTarget="target"/>',
    bad: '<forceCommunity:analyticsInteraction hitType="social"/>'
  },
  {
    id: 'analytics-timing-arguments',
    keys: [
      'forceCommunity:analyticsInteraction.timingCategory',
      'forceCommunity:analyticsInteraction.timingVar',
      'forceCommunity:analyticsInteraction.timingValue'
    ],
    good: '<forceCommunity:analyticsInteraction hitType="timing" timingCategory="category" timingVar="variable" timingValue="1"/>',
    bad: '<forceCommunity:analyticsInteraction hitType="timing"/>'
  },
  {
    id: 'gtag-timing-arguments',
    keys: ['forceCommunity:analyticsInteractionGtag.name', 'forceCommunity:analyticsInteractionGtag.value'],
    good: '<forceCommunity:analyticsInteractionGtag event="timing_complete" name="variable" value="1"/>',
    bad: '<forceCommunity:analyticsInteractionGtag event="timing_complete"/>'
  }
];

// These are dispositions of PARTICULAR evidence kinds, not claims that a property's type schema covers them.
const factKinds = new Set([
  'proof',
  'enumProof',
  'semanticsProof',
  'inclusive',
  'interpretation',
  'caseEvidence',
  'examples',
  'defaultsByType',
  'validExamples',
  'mode',
  'source'
]);
const exactReasons = new Map([
  [
    'metadataRequired',
    'Presence alone is not checked from this snapshot: effective defaults and framework-injected event/interface fields are not represented. Known literal-triggered requirements have separate witnesses.'
  ],
  [
    'requiredWhen',
    'Requirements controlled by literal analytics/draft values are tested separately; org-record-type requirements depend on org defaults.'
  ],
  [
    'requiredUnless',
    'Canvas referenceId/developerName fallback is version/deprecation-dependent; the snapshot has no effective defaults or client implementation.'
  ],
  [
    'requires',
    'Column literal grammar is separately tested. Toast template-data necessity depends on placeholder interpolation, not type-schema existence.'
  ],
  [
    'crossComponent',
    'Scoped matching is checked for complete static owned children/literal items; dynamic children and generated names remain unresolved.'
  ],
  [
    'catalogSaysRequiredWhen',
    'The source audit identifies a conditional requirement; the raw required flag is not treated as an unconditional type constraint.'
  ],
  [
    'nonempty',
    'Empty quoted values remain quiet under the explicit editing policy; recognized literal collections have independent cardinality checks.'
  ],
  [
    'blockedByCurrentEmptyLiteralBypass',
    'The intentional empty-value editing policy is recorded, not claimed validated.'
  ],
  [
    'grammarOpportunity',
    'The archived dependency resource parser and snapshot disagree about namespace wildcards. No version-independent stricter resource grammar was established.'
  ],
  [
    'mobileMaximum',
    'Map zoom mobile maximum depends on target viewport; the portable literal bound uses the documented desktop maximum.'
  ],
  ['below5000', 'Toast duration below 5000 explicitly normalizes to the default; not rejected.'],
  ['zeroAndNegative', 'Flow action nonpositive timeout explicitly means no timeout; valid.'],
  [
    'runtimeValidation',
    'Timezone aliases/support depend on target platform timezone data, not the language-server ICU version.'
  ],
  [
    'actualDomain',
    'The audited Boolean metadata is wrong; these properties are open error-message Strings in both UI and validation.'
  ],
  ['cardinality', 'Rich-text formats have no proven nonempty/unique requirement; do not invent one.'],
  [
    'knownValues',
    'Examples are not an exhaustive domain. Avatar shapes have separate schema tests; scope/alignment are not closed from partial examples.'
  ],
  [
    'unresolved',
    'Slider step supports the native input grammar; exact broader Aura forwarding is not inferred from sample values.'
  ],
  ['unknownDomainForTypes', 'Dynamic icons ellie/waffle have no exhaustive published option vocabulary.'],
  ['runtime', 'Dependency handler runtime filtering differs from lexical DefType membership; both are preserved.'],
  [
    'appliesTo',
    'Applicability depends on controlling input type; no value-type success is counted as applicability proof.'
  ],
  [
    'otherLiteral',
    'Special literal alternatives such as any/infinite are reviewed independently of numeric type checks.'
  ],
  ['offsets', 'Formatted time offsets are explicitly ignored, not authoring-invalid.'],
  ['integer', 'The empty recordForm.columns vendor type is corrected to an Integer count with a source link.'],
  [
    'caseSensitive',
    'Dependency resource names use the pinned case-sensitive enum; event/access case rules are separate.'
  ],
  [
    'missingAllowedValue',
    'The audit identifies a vocabulary omission; official Aura additions are explicitly exercised in schema-choice tests.'
  ],
  [
    'currentFalsePositive',
    'Known false-positive metadata/choices are corrected and exercised in native JSON-RPC hover/diagnostic tests.'
  ],
  [
    'otherBranch',
    'Menu kinds also accept a qualified descriptor, separately tested; this is not a closed four-token enum.'
  ],
  [
    'encoding',
    'Property-specific CSV versus List/ArrayList encodings are exercised, including the shared escaped-string lexer.'
  ],
  [
    'validationOpportunity',
    'Structured JSON/object data shapes are tested by family and review regressions; arbitrary executable JavaScript is never evaluated.'
  ],
  [
    'structuredOpportunity',
    'Nested field constraints require their own regression witnesses (map, options, columns); a mere Object schema is not counted as proof.'
  ],
  [
    'valuesByType',
    'Dynamic icon vocabularies are selected by a known literal type and exercised for all four documented finite types.'
  ],
  ['formats', 'Time format grammar is tested independently, including ignored offsets.']
]);
const records = evidence.map(record => ({
  ...record,
  coverage: numeric.some(test => test.id === record.id)
    ? 'boundary-witness'
    : choices.some(test => test.id === record.id)
      ? 'vocabulary-witness'
      : record.kind === 'default' || record.kind === 'defaults'
        ? 'default-witness'
        : record.kind === 'requiredWhen' && requirements.some(test => test.keys.includes(record.key))
          ? 'literal-requirement-witness'
          : record.kind === 'crossComponent'
            ? 'scoped-reference-witness'
            : categories.some(test => test.id === record.id) || formats.some(test => test.id === record.id)
              ? 'format-witness'
              : record.kind === 'crossAttribute' || record.kind === 'conditional'
                ? relationships.some(test => test.keys.includes(record.key))
                  ? 'relationship-witness'
                  : 'explicit-semantics'
                : factKinds.has(record.kind)
                  ? 'source-fact'
                  : exactReasons.has(record.kind)
                    ? 'specific-disposition'
                    : ['format', 'categories', 'maximum'].includes(record.kind)
                      ? 'format-or-runtime-bound'
                      : 'REVIEW-REQUIRED',
  reason:
    exactReasons.get(record.kind) ??
    (record.kind === 'crossAttribute' && ['force:recordData.fields', 'force:recordData.layoutType'].includes(record.key)
      ? 'Selector absence is not inferred from literal validation: service selectors may be assigned later, and this snapshot has no authoritative effective-default representation. Supplied selector format/exclusivity is separate from construction-time presence.'
      : record.kind === 'crossAttribute' && record.key.startsWith('lightning:slider.')
        ? 'Slider values explicitly clamp. Do not turn documented normalization into errors.'
        : record.kind === 'crossAttribute' && record.key.startsWith('aura:iteration.')
          ? 'An empty iteration interval is not proven invalid; no generic min<=max rule is imposed.'
          : 'See the independent evidence and dedicated witness; this record does not inherit completeness from the property type schema.')
}));
// These are explicit residual aspects, NOT hidden behind a successful type/grammar or related witness.
const unresolvedAspects = [
  {
    id: 'lightning:buttonIcon.size:bare-inverse-membership',
    reason:
      'The Aura size prose distinguishes bare/non-bare but does not assign bare-inverse explicitly. Both large and xx-small remain within its general supported-size union until implementation evidence resolves the grouping.'
  },
  {
    id: 'force:recordData:selector-presence',
    reason:
      'Literal format checks do not establish construction-time absence/default behavior for asynchronously configured data-service selectors. No required-presence claim is made.'
  },
  {
    id: 'force:canvasApp.developerName:referenceId-fallback',
    reason:
      'The current force-canvas-app reference requires developerName or applicationName, while the pinned snapshot also describes deprecated referenceId. A complete version-independent constructor/default contract for these alternatives was not established; none is falsely rejected.'
  }
];

describe('per-constraint source evidence (independent of property-schema counts)', () => {
  it('requires a separate disposition for every evidence aspect', () => {
    expect(new Set(records.map(record => record.id)).size).toBe(records.length);
    expect(records.filter(record => record.coverage === 'REVIEW-REQUIRED')).toEqual([]);
    expect(records.filter(record => record.kind === 'crossAttribute')).toHaveLength(36);
  });
  it.each(numeric)('$id checks the boundary, not just integer/decimal syntax', ({ good, bad }) => {
    expect(diagnose(good)).toEqual([]);
    expect(diagnose(bad).length).toBeGreaterThan(0);
  });
  it.each(choices)('$id exercises every independently audited member', record => {
    record.values.forEach(value => expect(diagnose(literal(record.key, value))).toEqual([]));
    expect(diagnose(literal(record.key, 'corgi')).length).toBeGreaterThan(0);
  });
  it.each(defaults)('$id preserves the independently recorded default', record =>
    expect(diagnose(literal(record.key, record.value))).toEqual([])
  );
  it.each(groupedDefaults)('$id preserves each recorded sibling default', record => {
    const tag = record.key.slice(0, record.key.lastIndexOf('.'));
    Object.entries(
      Schema.decodeUnknownSync(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(record.value)
    ).forEach(([attribute, value]) => expect(diagnose(literal(`${tag}.${attribute}`, value))).toEqual([]));
  });
  it.each([...categories, ...formats])('$id checks format/category rather than just String type', ({ good, bad }) => {
    expect(diagnose(good)).toEqual([]);
    expect(diagnose(bad).length).toBeGreaterThan(0);
  });
  it.each(relationships)('$id tests the documented relationship independently', ({ good, bad }) => {
    expect(diagnose(good)).toEqual([]);
    expect(diagnose(bad).length).toBeGreaterThan(0);
  });
  it.each(scopedReferences)('$id checks only locally complete inventories', ({ good, bad }) => {
    expect(diagnose(good)).toEqual([]);
    expect(diagnose(bad).length).toBeGreaterThan(0);
  });
  it.each(requirements)(
    '$id checks a literal-triggered requirement, not an unqualified required flag',
    ({ good, bad }) => {
      expect(diagnose(good)).toEqual([]);
      expect(diagnose(bad).length).toBeGreaterThan(0);
    }
  );
  it('does not call type-schema coverage completion of conditional requirements or nested fields', () => {
    expect(requirements.flatMap(test => test.keys)).toContain('forceCommunity:analyticsInteractionGtag.value');
    expect(scopedReferences.flatMap(test => test.keys)).toHaveLength(5);
    expect(records.filter(record => record.kind === 'metadataRequired')).toHaveLength(152);
    expect(
      records
        .filter(record => record.kind === 'metadataRequired')
        .every(record => record.coverage !== 'boundary-witness')
    ).toBe(true);
  });
  it('keeps remaining aspects visible even when the property already has a successful schema/witness', () => {
    expect(unresolvedAspects.every(aspect => aspect.reason.length > 0)).toBe(true);
    expect(unresolvedAspects.map(aspect => aspect.id)).toContain('force:recordData:selector-presence');
  });
});
