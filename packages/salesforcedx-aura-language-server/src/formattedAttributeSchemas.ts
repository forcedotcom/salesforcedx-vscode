/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Either from 'effect/Either';
import { escape } from 'effect/RegExp';
import * as Schema from 'effect/Schema';
import { isoDateTimeLiteral } from './dateAttributeSchemas';
import { finiteDecimalLiteral } from './numericAttributeSchemas';

const componentDescriptor = Schema.String.pipe(
  Schema.pattern(/^(?:[\w*]+:\/\/)?[\w*-]+[:.][\w*]+$/, {
    message: () => 'Expected a namespaced component descriptor, such as c:menuItem or markup://c:menuItem.'
  })
);
// Exact tag-descriptor grammar, including local names and optional prefixes (not target existence).
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/util/TypeParser.java
const definitionDescriptor = Schema.String.pipe(
  Schema.pattern(/^(?:[\w*]+:\/\/)?(?:[\w*-]+[:.])?[\w*]+$/, {
    message: () => 'Expected an Aura definition descriptor, such as c:example or markup://c:example.'
  })
);
const definitionDescriptors = Schema.split(',').pipe(
  Schema.compose(Schema.Array(Schema.Trim.pipe(Schema.compose(definitionDescriptor))))
);
export const openIconDescriptor = Schema.String.pipe(
  Schema.pattern(/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/, {
    message: () => 'Expected an icon descriptor in category:iconName format.'
  })
);
const menuTypes = Schema.Literal('action', 'checkbox', 'radio', 'separator');
const iconDescriptor = (categories: readonly [string, ...string[]]) =>
  Schema.String.pipe(
    Schema.pattern(new RegExp(`^(?:${categories.map(escape).join('|')}):[a-zA-Z0-9_-]+$`), {
      message: () => `Expected category:iconName, with category ${categories.join(' or ')}.`
    }),
    Schema.annotations({
      description: `Icon descriptor in category:iconName format. Supported categories: ${categories.join(', ')}. Icon existence depends on the org's SLDS release.`
    })
  );
const utilityIconDescriptor = iconDescriptor(['utility']);
export const avatarFallbackIconDescriptor = iconDescriptor(['standard', 'custom']);
export const avatarVariant = Schema.Literal('empty', 'circle', 'square').annotations({
  default: 'square',
  description:
    'Avatar shape. Circle and square are SLDS shapes; empty is retained from the bundled Aura reference vocabulary.'
});
export const auraTimeLiteral = Schema.String.pipe(
  Schema.pattern(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{3})?)?(?:Z|[+-](?:0\d|1[0-8]):[0-5]\d)?$/, {
    message: () => 'Expected HH:mm, HH:mm:ss or HH:mm:ss.SSS, optionally with an ISO timezone offset.'
  })
);
const fileExtension = String.raw`\.[^\s,'"\[\]<>/\\]+`;
const quotedExtension = `(?:'${fileExtension}'|"${fileExtension}")`;
// Same platform wire grammar as services/core/schemas/salesforceId; importing the extension would add a host dependency.
const recordId = Schema.String.pipe(
  Schema.pattern(/^(?:[a-zA-Z0-9]{15}|[a-zA-Z0-9]{18})$/, {
    message: () => 'Expected a 15- or 18-character Salesforce record ID. Existence is checked by Salesforce.'
  })
);
const mimeType = '[a-zA-Z0-9!#$&^_.+-]+/(?:[a-zA-Z0-9!#$&^_.+-]+|\\*)';
const acceptedFileType = `(?:${fileExtension}|${mimeType})`;

// DefDescriptor.DefType and DescriptorFilter.parseDefTypes: case-sensitive names, or wildcard ALONE.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura/src/main/java/org/auraframework/def/DefDescriptor.java
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura/src/main/java/org/auraframework/def/DescriptorFilter.java
const resourceType = Schema.Literal(
  'ATTRIBUTE',
  'APPLICATION',
  'COMPONENT',
  'EVENT',
  'HELPER',
  'INTERFACE',
  'CONTROLLER',
  'METHOD',
  'MODEL',
  'LIBRARY',
  'INCLUDE',
  'INCLUDE_REF',
  'RENDERER',
  'ACTION',
  'TYPE',
  'STYLE',
  'FLAVORED_STYLE',
  'FLAVORS',
  'FLAVOR_DEFAULT',
  'FLAVOR_INCLUDE',
  'FLAVOR_BUNDLE',
  'TOKEN',
  'TOKENS',
  'TOKENS_IMPORT',
  'TOKEN_DESCRIPTOR_PROVIDER',
  'TOKEN_MAP_PROVIDER',
  'DOCUMENTATION',
  'TESTSUITE',
  'TESTCASE',
  'PROVIDER',
  'REQUIRED_VERSION',
  'DESIGN',
  'ATTRIBUTE_DESIGN',
  'DESIGN_TEMPLATE',
  'DESIGN_TEMPLATE_REGION',
  'SVG',
  'MODULE',
  'REGISTEREVENT'
);
export const auraResourceTypeChoices = Schema.Literal('*', ...resourceType.literals);
export const auraResourceTypesSchema = Schema.Union(
  Schema.Literal('*'),
  Schema.split(',').pipe(Schema.compose(Schema.Array(Schema.Trim.pipe(Schema.compose(resourceType)))))
).annotations({
  default: ['COMPONENT'],
  description:
    'A comma-separated list of case-sensitive framework resource types, or * alone for all types. The dependency handler determines which resource kinds participate at runtime.',
  message: () => ({
    message: 'Expected * alone, or comma-separated Aura resource type names (for example COMPONENT,EVENT).',
    override: true
  })
});

/** Documented formats only; no closed list of icon names, extensions, records or custom components. */
export const formattedAttributeSchemas = [
  ...['forceCommunity:waveDashboard', 'wave:waveDashboard'].map(tag => ({
    tag,
    attribute: 'dashboardId',
    schema: recordId.pipe(
      Schema.pattern(/^0fk/i, {
        message: () => 'Expected an Analytics dashboard ID beginning with 0FK.'
      })
    )
  })),
  ...[
    ['force:navigateToComponent', 'componentDef'],
    ['aura:handler', 'event'],
    ['aura:registerEvent', 'type'],
    ['aura:application', 'extends'],
    ['aura:application', 'template'],
    ['aura:application', 'locationChangeEvent'],
    ['aura:component', 'extends'],
    ['aura:event', 'extends']
  ].map(([tag, attribute]) => ({ tag, attribute, schema: definitionDescriptor })),
  ...[
    ['aura:interface', 'extends'],
    ['aura:application', 'implements'],
    ['aura:component', 'implements']
  ].map(([tag, attribute]) => ({ tag, attribute, schema: definitionDescriptors })),
  ...['lightning:formattedNumber', 'ui:outputCurrency'].map(tag => ({
    tag,
    attribute: 'currencyCode',
    schema: Schema.String.pipe(
      Schema.pattern(/^[a-zA-Z]{3}$/, {
        message: () =>
          'Expected a three-letter ISO 4217 currency code, such as USD. Code assignment is not frozen to a bundled list.'
      })
    )
  })),
  {
    tag: 'lightning:input',
    attribute: 'accept',
    schema: Schema.Trim.pipe(
      Schema.pattern(new RegExp(`^(?:${acceptedFileType}(?:\\s*,\\s*${acceptedFileType})*)?$`), {
        message: () =>
          'Expected comma-separated file extensions or MIME types, such as .pdf, image/* or application/pdf.'
      })
    )
  },
  ...[
    ['lightning:button', 'iconName'],
    ['lightning:tab', 'endIconName'],
    ['lightning:verticalNavigationItemIcon', 'iconName'],
    ['lightning:buttonStateful', 'iconNameWhenHover'],
    ['lightning:buttonStateful', 'iconNameWhenOff'],
    ['lightning:buttonStateful', 'iconNameWhenOn'],
    ['lightning:card', 'iconName'],
    ['lightning:buttonMenu', 'iconName'],
    ['lightning:helptext', 'iconName'],
    ['lightning:menuItem', 'iconName'],
    ['lightning:menuItem', 'prefixIconName'],
    ['lightning:icon', 'iconName']
  ].map(([tag, attribute]) => ({ tag, attribute, schema: openIconDescriptor })),
  ...['wave:discoverResponse', 'wave:update'].map(tag => ({
    tag,
    attribute: 'id',
    schema: recordId
  })),
  ...['lightning:formattedDateTime', 'lightning:relativeDateTime'].map(tag => ({
    tag,
    attribute: 'value',
    schema: Schema.Union(finiteDecimalLiteral, isoDateTimeLiteral)
  })),
  ...['actionMenuItem', 'menuItem', 'radioMenuItem', 'checkboxMenuItem'].map(name => ({
    tag: `ui:${name}`,
    attribute: 'type',
    schema: Schema.Union(menuTypes, componentDescriptor).annotations({
      description: 'An action, checkbox, radio, separator, or namespaced custom component descriptor.'
    }),
    choices: menuTypes
  })),
  { tag: 'lightning:avatar', attribute: 'fallbackIconName', schema: avatarFallbackIconDescriptor },
  ...['lightning:tab', 'lightning:buttonIcon', 'lightning:buttonIconStateful', 'lightningcommunity:backButton'].map(
    tag => ({
      tag,
      attribute: 'iconName',
      schema: utilityIconDescriptor
    })
  ),
  {
    tag: 'lightning:input',
    attribute: 'pattern',
    schema: Schema.String.pipe(
      Schema.filter(
        value => [undefined, 'u', 'v'].some(flags => Either.isRight(Either.try(() => new RegExp(value, flags)))),
        {
          message: () => 'Expected syntactically valid JavaScript regular expression source (without / delimiters).'
        }
      )
    )
  },
  ...['ui:outputDateTime', 'ui:inputDateTime', 'ui:inputDate', 'ui:outputDate'].map(tag => ({
    tag,
    attribute: 'value',
    schema: isoDateTimeLiteral
  })),
  { tag: 'lightning:formattedTime', attribute: 'value', schema: auraTimeLiteral },
  {
    tag: 'lightning:fileUpload',
    attribute: 'accept',
    schema: Schema.String.pipe(
      Schema.pattern(
        new RegExp(
          `^\\s*(?:${fileExtension}(?:\\s*,\\s*${fileExtension})*|\\[\\s*(?:${quotedExtension}(?:\\s*,\\s*${quotedExtension})*\\s*,?)?\\s*\\])\\s*$`
        ),
        { message: () => 'Expected comma-separated file extensions (.pdf, .png), or a quoted array of extensions.' }
      )
    )
  }
];
