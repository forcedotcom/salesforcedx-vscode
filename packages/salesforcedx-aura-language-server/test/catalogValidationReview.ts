/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNotUndefined } from 'effect/Predicate';
import { attributeValueRule } from '../src/attributeValueSchemas';
import audit from './fixtures/attributeCatalogAudit.json';

const conditional = new Map([
  [
    'force:showToast.messageTemplate',
    'Known literal placeholder indices require template data; data cardinality is checked only for a complete literal array.'
  ],
  ...[
    'lightning:tree.selectedItem',
    'lightning:progressIndicator.currentStep',
    'lightning:tabset.selectedTabId',
    'lightning:accordion.activeSectionName',
    'lightning:verticalNavigation.selectedItem'
  ].map(
    key =>
      [
        key,
        'Membership is checked only against complete, static, locally owned child declarations or literal item data.'
      ] as const
  ),
  [
    'forceCommunity:analyticsInteractionGtag.event',
    'A literal timing_complete event requires its documented companion attributes; unknown event data are not guessed.'
  ],
  [
    'lightning:dynamicIcon.option',
    'Closed for literal eq/score/strength/trend types; ellie/waffle options are not exhaustively documented.'
  ],
  ...['min', 'max', 'value', 'step'].map(
    name =>
      [
        `lightning:input.${name}`,
        'The literal type selects numeric/date/time contracts; bindings and irrelevant text-input constraints are not guessed.'
      ] as const
  ),
  [
    'aura:attribute.default',
    'Declared basic scalar types and their arrays select native schemas. Scalar String is open; Apex/custom object domains require their actual definition.'
  ],
  [
    'aura:set.value',
    'Use the enclosing builtin contract or a directly indexed custom attribute declaration. Unknown targets and inherited declarations not present in the index are not guessed.'
  ],
  ...[
    'lightning:combobox.value',
    'lightning:radioGroup.value',
    'lightning:checkboxGroup.value',
    'lightning:dualListbox.value',
    'lightning:dualListbox.values',
    'lightning:dualListbox.requiredOptions'
  ].map(key => [key, 'Check selection membership only when the entire options list is a valid literal.'] as const),
  ...['forceCommunity:waveDashboard.developerName', 'wave:waveDashboard.developerName'].map(
    key =>
      [
        key,
        'A valid literal dashboardId and nonempty literal developerName are mutually exclusive; dynamic alternatives remain unresolved.'
      ] as const
  )
]);
const openFamilies = new Map([
  ['open-css-class-list', 'Arbitrary stylesheet class names, not style declarations or a closed SLDS enum.'],
  ['open-string', 'Independently reviewed free text, names and identifiers without a proven closed literal domain.'],
  [
    'open-collection',
    'No closed element vocabulary. Aura List/ArrayList/String[] converters accept different encodings, including ordinary strings/CSV; strict JSON would reject valid literals.'
  ],
  [
    'finite-service-vocabulary-needs-proof',
    'Service-dependent feed strategies/designs are introduced with include, not an exhaustive API list.'
  ],
  [
    'open-id-reference-list',
    'Whitespace-separated element references; target existence is document/symbol validation, not a finite literal vocabulary.'
  ],
  [
    'open-html-autocomplete-grammar',
    'Native browser autocomplete supports ordered composite and section-* tokens; not an Aura on/off enum.'
  ],
  [
    'open-uri-or-url',
    'Relative and external references remain open; availability and route/asset resolution require their owner.'
  ],
  [
    'incorrect-current-boolean-rule',
    'Official Aura error-message properties are free-form String, correcting erroneous vendor Boolean metadata.'
  ],
  [
    'finite-string-needs-proof',
    'The Aura references do not establish an exhaustive scope/alignment vocabulary; do not invent active-area spellings or borrow LWC alternatives.'
  ],
  [
    'incorrect-integer-metadata',
    'A phone identifier is String, preserving +, punctuation, extensions and leading zeroes; not an Integer.'
  ],
  [
    'open-service-vocabulary',
    'Deflection signal source types are defined by the service, not enumerated in the catalog.'
  ],
  [
    'text-or-structured-string',
    'Message content can be plain text or structured text; requiring JSON would reject valid text.'
  ],
  ['open-browsing-context-name', 'HTML targets include arbitrary named windows as well as reserved keywords.'],
  [
    'open-css-dimension',
    'CSS dimensions include numeric pixels, units, percentages and CSS expressions; not numeric-only strings.'
  ],
  ['open-extensible-vocabulary', 'Default slide names are examples; custom slide developer names remain valid.'],
  [
    'numeric-string-format-needs-proof',
    'Canvas exposes String dimensions described in pixels, but no verified numeric-only lexical contract. Do not reject CSS/unit strings by assuming Integer.'
  ],
  [
    'number-or-infinite-string-needs-proof',
    'Canvas maximum dimensions explicitly include infinite; the reference does not establish an exhaustive dimension grammar.'
  ],
  [
    'open-string-needs-proof',
    'No exhaustive Aura Canvas scrolling vocabulary was established; do not import Visualforce values.'
  ],
  [
    'identifier-string-needs-proof',
    'Names/iteration variables are symbols, not finite strings. Archived attribute-name validation has compatibility quirks; do not invent a JavaScript identifier restriction.'
  ],
  [
    'open-type-reference',
    'Custom Apex, generic, collection and component types extend the builtin type names; type resolution belongs to the framework.'
  ],
  [
    'locale-provider-conditional',
    'Deprecated locale properties use Locale Value Provider behavior; other literals explicitly fall back, so they are not rejected as invalid locale enums.'
  ]
]);
const openProperties = new Map([
  ...['lightning:card.footer', 'lightning:card.title'].map(
    key =>
      [key, 'The literal can be any display text; component-valued bindings are a separate accepted form.'] as const
  ),
  ...['lightning:availableForChatterExtensionRenderer.payload', 'lightning:sendChatterExtensionPayload.payload'].map(
    key => [key, 'Application-defined opaque payload has no imposed shape; Object also accepts scalar data.'] as const
  )
]);
const runtimeFamilies = new Map([
  [
    'component-facet',
    'Component instances/definition collections are constructed/resolved through markup or bindings; text can also become an Aura text facet.'
  ],
  [
    'action-reference',
    'Action/function references require controller resolution; binding target/member resolution is not implemented by literal validation.'
  ],
  [
    'action-empty-type',
    'These input callbacks have missing vendor types but documented action semantics; function resolution requires the controller.'
  ],
  [
    'action-or-expression-string',
    'String metadata describes an action/expression reference, not a closed scalar; resolution requires its controller/value provider.'
  ],
  [
    'open-timezone-format',
    'Timezone names/aliases depend on the platform/browser timezone database; a frozen local enumeration is not authoritative.'
  ],
  [
    'open-number-format-pattern',
    'Locale-dependent number-format patterns are interpreted by the Aura localization service, not Intl currency/style enums.'
  ],
  [
    'open-java-date-format-pattern',
    'Legacy date-format patterns depend on the Aura localization implementation; do not substitute JavaScript Intl or guessed Java pattern syntax.'
  ],
  [
    'controller-reference-string',
    'Apex controller class names require project/org class resolution, not a frozen class-name list.'
  ]
]);
const structuredRuntimeReasons = new Map([
  ...[
    'lightning:input.validity',
    'lightning:dualListbox.validity',
    'lightning:select.validity',
    'lightning:combobox.validity',
    'lightning:radioGroup.validity',
    'lightning:textarea.validity'
  ].map(
    key =>
      [key, 'Read-only validity state is supplied by the input/browser, not authored as a scalar literal.'] as const
  ),
  ['lightning:input.files', 'A browser FileList contains live File objects; JSON strings cannot supply those objects.'],
  ...['aura:valueRender.value', 'aura:valueDestroy.value', 'aura:valueInit.value'].map(
    key => [key, 'The framework supplies the live component instance for this lifecycle event.'] as const
  ),
  ...['aura:valueChange.oldValue', 'aura:valueChange.value'].map(
    key =>
      [
        key,
        'The changed application value can have any runtime type; metadata does not provide its source attribute type.'
      ] as const
  ),
  ...[
    'clients:hasEventContext.dates',
    'clients:hasItemContext.people',
    'forceCommunity:navigationMenuBase.menuItems'
  ].map(key => [key, 'Read-only context/navigation data is populated by the platform.'] as const),
  ['lightningcommunity:deflectionSignal.callback', 'A callback is a live function, not a JSON or scalar literal.'],
  [
    'lightningcommunity:deflectionSignal.payload',
    'The service defines payload shape conditionally on its extensible sourceType.'
  ],
  ...[
    'force:recordView.record',
    'force:inputField.value',
    'force:outputField.value',
    'force:recordData.targetFields',
    'force:recordData.targetRecord'
  ].map(
    key =>
      [key, 'Record/field structure and scalar type require the selected org SObject schema and runtime data.'] as const
  )
]);

/** Full independent input inventory projected onto current implementation; no unclassified fallback is accepted. */
export const catalogValidationReview = Object.entries(audit).flatMap(([family, review]) =>
  review.attributes.map(([key, declaredType, metadataSha256]) => {
    const separator = key.lastIndexOf('.');
    const rule = attributeValueRule(key.slice(0, separator), key.slice(separator + 1));
    const conditionalReason = conditional.get(key);
    const openReason = openProperties.get(key) ?? openFamilies.get(family);
    const runtimeReason =
      family === 'structured-or-polymorphic-value' ? structuredRuntimeReasons.get(key) : runtimeFamilies.get(family);
    const classification = isNotUndefined(rule)
      ? 'type-schema'
      : isNotUndefined(conditionalReason)
        ? 'conditional'
        : isNotUndefined(openReason)
          ? 'intentionally-open'
          : isNotUndefined(runtimeReason)
            ? 'runtime-validation'
            : 'review-required';
    return {
      key,
      declaredType,
      metadataSha256,
      family,
      classification,
      reason: isNotUndefined(rule)
        ? `Type/grammar schema (${family}), NOT a claim that all documented constraints are complete. See per-constraint evidence records.`
        : (conditionalReason ?? openReason ?? runtimeReason ?? 'A reviewed disposition is required.')
    };
  })
);
