/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isNotUndefined, isNumber, isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as AST from 'effect/SchemaAST';
import * as SchemaIssue from 'effect/SchemaIssue';
import * as SchemaTransformation from 'effect/SchemaTransformation';
import { attributeCatalog } from './attributeCatalog';
import { auraBasicArraySchema, auraLiteralSchema, structuredAttributeSchemas } from './auraLiteralSchemas';
import { auraDateLiteral, isoDateTimeLiteral } from './dateAttributeSchemas';
import { definitionNameSchemas } from './definitionNameSchemas';
import {
  auraResourceTypeChoices,
  auraResourceTypesSchema,
  auraTimeLiteral,
  avatarVariant,
  commaSeparatedStrings,
  formattedAttributeSchemas
} from './formattedAttributeSchemas';
import { refineLiteralRelations } from './literalAttributeRelations';
import { mapAttributeSchemas, mapMarkersLiteral } from './mapAttributeSchemas';
import {
  auraNumericLiteralSchemas,
  finiteDecimalLiteral,
  integerLiteral,
  numericAttributeSchema,
  stepLiteral
} from './numericAttributeSchemas';
import { selectOptionsSchemas, selectOptionValueSchema } from './selectOptionsSchemas';
import { tableColumnsSchema } from './tableColumnSchemas';

export const attributeRule = (
  tag: string,
  attribute: string,
  schema: Schema.Decoder<unknown>,
  choices?: { readonly literals: readonly string[] }
) => ({
  tag,
  attribute,
  schema,
  values: choices?.literals ?? [],
  isValid: (value: unknown) => Option.isSome(Schema.decodeUnknownOption(schema)(value)),
  error: (value: string) =>
    Schema.decodeUnknownResult(schema)(value).pipe(
      Result.getFailure,
      Option.map(error =>
        SchemaIssue.makeFormatterStandardSchemaV1()(error.issue)
          .issues.map(issue =>
            (issue.path?.length ?? 0) > 0 ? `${issue.path?.map(String).join('.')}: ${issue.message}` : issue.message
          )
          .join('; ')
      )
    ),
  code:
    tag === 'aura:event' && attribute === 'type'
      ? 'aura-event-type'
      : tag === 'lightning:formattedNumber' && attribute === 'style'
        ? 'aura-formatted-number-style'
        : 'aura-attribute-value',
  documentation: [
    AST.resolveDescription(schema.ast),
    choices && `Allowed values: ${choices.literals.map(value => `\`${value}\``).join(', ')}.`,
    Option.map(
      Option.fromUndefinedOr(AST.resolveAt<unknown>('default')(schema.ast)),
      value => `Default: \`${String(value)}\`.`
    ).pipe(Option.getOrUndefined)
  ]
    .filter(isString)
    .join('\n\n')
});

const enumeration = <L extends readonly [string, ...string[]]>(
  tag: string,
  attribute: string,
  schema: Schema.Literals<L>
) => {
  const validatedSchema = schema.annotate({
    message: `Expected ${schema.literals.join(', ')}.`
  });
  return attributeRule(
    tag,
    attribute,
    tag === 'aura:event' && attribute === 'type'
      ? Schema.String.pipe(Schema.decode(SchemaTransformation.toUpperCase()), Schema.decodeTo(validatedSchema))
      : validatedSchema,
    schema
  );
};

const fieldVariant = Schema.Literals(['standard', 'label-inline', 'label-hidden', 'label-stacked']).annotate({
  description:
    'Changes label placement. A hidden label remains available to assistive technology; inline aligns the label horizontally; stacked places it above the field.'
});
const standardFieldVariant = fieldVariant.annotate({ default: 'standard' });
const density = Schema.Literals(['compact', 'comfy', 'auto']).annotate({
  description:
    'Controls field and label arrangement. Compact places labels beside fields; comfy places them above fields. Auto uses Display Density and form width.',
  default: 'auto'
});
const buttonType = Schema.Literals(['button', 'reset', 'submit']).annotate({
  default: 'button',
  description: 'The HTML button behavior.'
});
const iconSize = Schema.Literals(['xx-small', 'x-small', 'small', 'medium', 'large']).annotate({
  default: 'medium',
  description: 'The size of the icon.'
});
const size = Schema.Literals(['x-small', 'small', 'medium', 'large']).annotate({
  description: 'The displayed size.'
});
const mediumSize = size.annotate({ default: 'medium' });
const support = Schema.Literals(['PROTO', 'DEPRECATED', 'BETA', 'GA']).annotate({ description: 'The support level.' });
const whitespace = Schema.Literals(['preserve', 'optimize']).annotate({
  default: 'optimize',
  description: 'Preserves or removes unnecessary markup whitespace.'
});
const numericDatePart = Schema.Literals(['numeric', '2-digit']);
const namedDatePart = Schema.Literals(['narrow', 'short', 'long']);

// Official Aura references correct omissions in the bundled snapshot (not LWC's similarly named APIs):
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-button-menu.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-formatted-date-time.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-helptext.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-input.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-slider.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-progress-ring.html
/** Curated closed string attributes from the bundled catalogs; annotations own their UI documentation. */
export const attributeEnums = [
  enumeration(
    'aura:event',
    'type',
    Schema.Literals(['COMPONENT', 'APPLICATION', 'VALUE']).annotate({
      description: 'The event type. VALUE is a framework event type; public events normally use the other types.'
    })
  ),
  ...['aura:application', 'aura:component', 'aura:event', 'aura:interface'].map(tag =>
    enumeration(tag, 'support', support)
  ),
  ...['aura:application', 'aura:component'].map(tag => enumeration(tag, 'whitespace', whitespace)),
  enumeration(
    'aura:application',
    'render',
    Schema.Literals(['client', 'server', 'auto']).annotate({
      default: 'auto',
      description:
        'Selects the renderer. Auto determines rendering from framework dependencies. Client rendering allows inspection during testing.'
    })
  ),
  ...[
    'input',
    'checkboxGroup',
    'dualListbox',
    'inputLocation',
    'inputName',
    'inputAddress',
    'select',
    'radioGroup',
    'textarea'
  ].map(name => enumeration(`lightning:${name}`, 'variant', standardFieldVariant)),
  enumeration(
    'lightning:combobox',
    'variant',
    Schema.Literals([...standardFieldVariant.literals, 'button']).annotate({
      default: 'standard',
      description:
        'Field label placement, or button appearance with support for option icons. The Aura combobox reference documents the button variant.'
    })
  ),
  enumeration('lightning:avatar', 'variant', avatarVariant),
  // https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/clients-has-item-context.html
  enumeration(
    'clients:hasItemContext',
    'mode',
    Schema.Literals(['view', 'edit']).annotate({ description: 'Read-only item mode supplied by the mail integration.' })
  ),
  enumeration(
    'clients:hasItemContext',
    'source',
    Schema.Literals(['email', 'event']).annotate({
      description: 'Read-only email or appointment source supplied by the mail integration.'
    })
  ),
  enumeration(
    'lightning:inputField',
    'variant',
    fieldVariant.annotate({
      description:
        'Changes label placement. When omitted, the parent form density determines label placement. Hidden labels remain accessible to assistive technology.'
    })
  ),
  enumeration(
    'lightning:input',
    'type',
    Schema.Literals([
      'checkbox',
      'checkbox-button',
      'color',
      'date',
      'datetime',
      'time',
      'email',
      'file',
      'password',
      'range',
      'search',
      'tel',
      'url',
      'number',
      'toggle',
      'text'
    ]).annotate({
      default: 'text',
      description: 'The input type. Availability and display depend on the device and input-specific attributes.'
    })
  ),
  ...['recordViewForm', 'recordForm', 'recordEditForm'].map(name =>
    enumeration(`lightning:${name}`, 'density', density)
  ),
  ...['button', 'buttonIcon'].map(name => enumeration(`lightning:${name}`, 'type', buttonType)),
  enumeration('ui:button', 'buttonType', buttonType),
  ...['button', 'buttonIcon'].map(name =>
    enumeration(
      `lightning:${name}`,
      'ariaLive',
      Schema.Literals(['assertive', 'polite', 'off']).annotate({
        description: 'Indicates how assistive technologies announce button updates.'
      })
    )
  ),
  ...['path', 'picklistPath'].map(name =>
    enumeration(
      `lightning:${name}`,
      'variant',
      Schema.Literals(['linear', 'non-linear']).annotate({
        default: 'linear',
        description:
          'Changes path appearance. Completed steps show a checkmark in a linear path and the step name in a non-linear path.'
      })
    )
  ),
  enumeration(
    'force:showToast',
    'type',
    Schema.Literals(['error', 'warning', 'success', 'info', 'other']).annotate({
      default: 'other',
      description: 'The toast type. The default looks informational but has no icon unless key specifies one.'
    })
  ),
  enumeration(
    'force:recordData',
    'mode',
    Schema.Literals(['VIEW', 'EDIT']).annotate({
      default: 'VIEW',
      description: 'The mode in which to load the record.'
    })
  ),
  enumeration(
    'lightning:map',
    'listView',
    Schema.Literals(['visible', 'hidden', 'auto']).annotate({
      default: 'auto',
      description:
        'Shows or hides the locations list. Auto shows the list only when multiple markers are present. Invalid values hide the list.'
    })
  ),
  enumeration(
    'forceChatter:publisher',
    'context',
    Schema.Literals(['RECORD', 'GLOBAL']).annotate({
      description: 'Case-sensitive publisher context: a record feed or all other feed types respectively.'
    })
  ),
  enumeration(
    'lightning:button',
    'iconPosition',
    Schema.Literals(['left', 'right']).annotate({
      default: 'left',
      description: 'The icon position relative to the body.'
    })
  ),
  enumeration(
    'lightning:button',
    'variant',
    Schema.Literals([
      'base',
      'neutral',
      'brand',
      'brand-outline',
      'destructive',
      'destructive-text',
      'inverse',
      'success'
    ]).annotate({ default: 'neutral', description: 'Changes the button appearance.' })
  ),
  enumeration(
    'wave:discoverResponse',
    'type',
    Schema.Literals(['dashboard']).annotate({ description: 'The Analytics asset type.' })
  ),
  enumeration(
    'wave:update',
    'type',
    Schema.Literals(['dashboard']).annotate({ description: 'The Analytics asset type.' })
  ),
  enumeration(
    'lightning:input',
    'dateStyle',
    Schema.Literals(['short', 'medium', 'long']).annotate({
      default: 'medium',
      description: 'Locale-specific date display style for date and datetime inputs. Has no effect on mobile devices.'
    })
  ),
  enumeration(
    'lightning:input',
    'timeStyle',
    Schema.Literals(['short', 'medium', 'long']).annotate({
      default: 'short',
      description:
        'Time display style for time and datetime inputs. Medium and long currently look the same. Has no effect on mobile devices.'
    })
  ),
  enumeration(
    'lightning:input',
    'formatter',
    Schema.Literals(['decimal', 'percent', 'percent-fixed', 'currency']).annotate({
      description: 'The formatter for number input.'
    })
  ),
  enumeration(
    'force:showToast',
    'mode',
    Schema.Literals(['pester', 'sticky', 'dismissible']).annotate({
      default: 'dismissible',
      description: 'Controls toast dismissal. The default displays a close button.'
    })
  ),
  enumeration(
    'lightning:layoutItem',
    'alignmentBump',
    Schema.Literals(['left', 'top', 'right', 'bottom']).annotate({
      description: 'The direction to bump adjacent layout items.'
    })
  ),
  enumeration(
    'lightning:layoutItem',
    'padding',
    Schema.Literals([
      'horizontal-small',
      'horizontal-medium',
      'horizontal-large',
      'around-small',
      'around-medium',
      'around-large'
    ]).annotate({ description: 'Padding on the horizontal sides or all sides of the container.' })
  ),
  enumeration('lightning:avatar', 'size', mediumSize),
  enumeration(
    'lightning:layout',
    'horizontalAlign',
    Schema.Literals(['center', 'space', 'spread', 'end']).annotate({
      description: 'How to distribute layout items horizontally.'
    })
  ),
  enumeration(
    'lightning:layout',
    'verticalAlign',
    Schema.Literals(['start', 'center', 'end', 'stretch']).annotate({
      description: 'How to distribute layout items vertically.'
    })
  ),
  enumeration(
    'lightning:layout',
    'pullToBoundary',
    Schema.Literals(['small', 'medium', 'large']).annotate({
      description: 'Pulls items to layout boundaries; corresponds to layout item padding.'
    })
  ),
  enumeration(
    'lightning:buttonIcon',
    'size',
    iconSize.annotate({
      description:
        'Button icon size. The largest size applies only to bare variants; the smallest applies only to non-bare variants.'
    })
  ),
  enumeration(
    'lightning:buttonIcon',
    'variant',
    Schema.Literals([
      'bare',
      'container',
      'brand',
      'border',
      'border-filled',
      'bare-inverse',
      'border-inverse'
    ]).annotate({ default: 'border', description: 'Changes the button icon appearance.' })
  ),
  enumeration(
    'lightning:dynamicIcon',
    'type',
    Schema.Literals(['ellie', 'eq', 'score', 'strength', 'trend', 'waffle']).annotate({
      description: 'The Lightning Design System dynamic icon name.'
    })
  ),
  enumeration(
    'ui:message',
    'severity',
    Schema.Literals(['message', 'confirm', 'info', 'warning', 'error']).annotate({
      default: 'message',
      description: 'The message severity.'
    })
  ),
  enumeration(
    'lightning:progressIndicator',
    'type',
    Schema.Literals(['base', 'path']).annotate({ default: 'base', description: 'The visual pattern of the indicator.' })
  ),
  enumeration(
    'lightning:progressIndicator',
    'variant',
    Schema.Literals(['base', 'shaded']).annotate({
      default: 'base',
      description: 'Changes base-type appearance. Shaded adds a light gray border to step indicators.'
    })
  ),
  enumeration(
    'lightning:formattedName',
    'format',
    Schema.Literals(['short', 'medium', 'long']).annotate({ default: 'long', description: 'Name display format.' })
  ),
  enumeration(
    'lightning:outputField',
    'variant',
    Schema.Literals(['standard', 'label-hidden']).annotate({
      default: 'standard',
      description: 'Changes output appearance.'
    })
  ),
  enumeration(
    'forceCommunity:analyticsInteraction',
    'hitType',
    Schema.Literals(['event', 'social', 'exception', 'timing']).annotate({ description: 'The interaction hit type.' })
  ),
  enumeration(
    'lightning:tabset',
    'variant',
    Schema.Literals(['default', 'scoped', 'vertical']).annotate({ description: 'Changes tabset appearance.' })
  ),
  enumeration(
    'force:recordView',
    'type',
    Schema.Literals(['FULL']).annotate({ default: 'FULL', description: 'The record display layout.' })
  ),
  enumeration('lightning:progressBar', 'size', mediumSize),
  enumeration(
    'lightning:progressBar',
    'variant',
    Schema.Literals(['base', 'circular']).annotate({ description: 'Changes progress bar appearance.' })
  ),
  enumeration(
    'lightning:recordForm',
    'layoutType',
    Schema.Literals(['Compact', 'Full']).annotate({
      description: 'The form layout. Creating records requires the full layout.'
    })
  ),
  enumeration(
    'lightning:recordForm',
    'mode',
    Schema.Literals(['view', 'edit', 'readonly']).annotate({
      description:
        'Interaction and display style. Without a record ID the default creates a record; with an ID the default displays editable field values.'
    })
  ),
  enumeration(
    'lightning:buttonStateful',
    'variant',
    Schema.Literals(['brand', 'destructive', 'inverse', 'neutral', 'success', 'text']).annotate({
      default: 'neutral',
      description: 'Changes button appearance.'
    })
  ),
  enumeration(
    'lightning:card',
    'variant',
    Schema.Literals(['base', 'narrow']).annotate({ default: 'base', description: 'Changes card appearance.' })
  ),
  enumeration(
    'lightning:availableForChatterExtensionRenderer',
    'variant',
    Schema.Literals(['FEED', 'PREVIEW']).annotate({
      default: 'FEED',
      description: 'The location where the extension is rendered.'
    })
  ),
  enumeration('lightning:buttonMenu', 'iconSize', iconSize),
  enumeration(
    'lightning:buttonMenu',
    'menuAlignment',
    Schema.Literals(['auto', 'left', 'center', 'right', 'bottom-left', 'bottom-center', 'bottom-right']).annotate({
      default: 'left',
      description: 'Menu alignment relative to the button. Auto uses available space.'
    })
  ),
  enumeration(
    'lightning:buttonMenu',
    'variant',
    Schema.Literals(['bare', 'container', 'border', 'border-filled', 'bare-inverse', 'border-inverse']).annotate({
      default: 'border',
      description: 'Changes button appearance.'
    })
  ),
  enumeration(
    'lightning:formattedNumber',
    'currencyDisplayAs',
    Schema.Literals(['symbol', 'code', 'name']).annotate({
      default: 'symbol',
      description: 'How currency is displayed.'
    })
  ),
  enumeration(
    'lightning:formattedNumber',
    'style',
    Schema.Literals(['decimal', 'currency', 'percent', 'percent-fixed']).annotate({
      default: 'decimal',
      description: 'The number formatting style.'
    })
  ),
  enumeration(
    'lightning:spinner',
    'size',
    Schema.Literals(['small', 'medium', 'large']).annotate({ default: 'medium', description: 'The spinner size.' })
  ),
  enumeration(
    'lightning:spinner',
    'variant',
    Schema.Literals(['base', 'brand', 'inverse']).annotate({
      default: 'base',
      description: 'Changes spinner appearance.'
    })
  ),
  enumeration(
    'lightning:inputRichText',
    'variant',
    Schema.Literals(['bottom-toolbar']).annotate({ description: 'Displays the toolbar below the text box.' })
  ),
  enumeration(
    'lightning:datatable',
    'defaultSortDirection',
    Schema.Literals(['asc', 'desc']).annotate({
      default: 'asc',
      description: 'The default sorting direction on an unsorted column.'
    })
  ),
  enumeration(
    'lightning:datatable',
    'sortedDirection',
    Schema.Literals(['asc', 'desc']).annotate({
      description: 'The sorting direction. Sort the data using the onsort handler.'
    })
  ),
  enumeration(
    'lightning:helptext',
    'iconVariant',
    Schema.Literals(['bare', 'inverse', 'warning', 'error']).annotate({
      default: 'bare',
      description: 'Changes icon appearance.'
    })
  ),
  enumeration(
    'lightning:radioGroup',
    'type',
    Schema.Literals(['radio', 'button']).annotate({ default: 'radio', description: 'The radio group style.' })
  ),
  ...['day', 'hour', 'minute', 'second', 'year'].map(attribute =>
    enumeration('lightning:formattedDateTime', attribute, numericDatePart)
  ),
  ...['era', 'weekday'].map(attribute => enumeration('lightning:formattedDateTime', attribute, namedDatePart)),
  enumeration(
    'lightning:formattedDateTime',
    'month',
    Schema.Literals(['numeric', '2-digit', 'narrow', 'short', 'long']).annotate({
      description: 'Month display format.'
    })
  ),
  enumeration(
    'lightning:formattedDateTime',
    'timeZoneName',
    Schema.Literals(['short', 'long']).annotate({ description: 'Time zone display style: abbreviation or full name.' })
  ),
  enumeration(
    'lightning:progressRing',
    'direction',
    Schema.Literals(['fill', 'drain']).annotate({
      default: 'fill',
      description: 'Color flow from the top of the ring: clockwise or counterclockwise respectively.'
    })
  ),
  enumeration(
    'lightning:progressRing',
    'size',
    Schema.Literals(['medium', 'large']).annotate({ default: 'medium', description: 'The progress ring size.' })
  ),
  enumeration(
    'lightning:progressRing',
    'variant',
    Schema.Literals(['base', 'active-step', 'warning', 'expired', 'base-autocomplete']).annotate({
      default: 'base',
      description: 'Changes progress ring appearance.'
    })
  ),
  enumeration(
    'force:recordData',
    'layoutType',
    Schema.Literals(['FULL', 'COMPACT']).annotate({
      description: 'The layout to query. Specify layoutType and/or fields.'
    })
  ),
  enumeration('lightning:icon', 'size', iconSize),
  enumeration(
    'lightning:icon',
    'variant',
    Schema.Literals(['inverse', 'success', 'warning', 'error']).annotate({
      description: 'Changes utility icon appearance. Inverse implements white fill on dark backgrounds.'
    })
  ),
  enumeration(
    'lightning:buttonIconStateful',
    'size',
    Schema.Literals(['xx-small', 'x-small', 'small', 'medium']).annotate({
      default: 'medium',
      description: 'The button icon size.'
    })
  ),
  enumeration(
    'lightning:buttonIconStateful',
    'variant',
    Schema.Literals(['border', 'border-filled', 'border-inverse']).annotate({
      default: 'border',
      description: 'Changes button icon appearance.'
    })
  ),
  enumeration(
    'lightning:slider',
    'size',
    size.annotate({
      description: 'The input range size. Omitting a size uses the base appearance.'
    })
  ),
  enumeration(
    'lightning:slider',
    'type',
    Schema.Literals(['horizontal', 'vertical']).annotate({
      default: 'horizontal',
      description: 'The orientation of the input range.'
    })
  ),
  enumeration(
    'lightning:slider',
    'variant',
    Schema.Literals(['standard', 'label-hidden']).annotate({
      default: 'standard',
      description: 'Changes slider appearance.'
    })
  )
];

// Grammar and conflicts: DefinitionAccessImpl.parseAccessItem / validate (not just the catalog's scope examples).
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/DefinitionAccessImpl.java
const accessScope = Schema.Literals(['global', 'internal', 'private', 'privileged', 'public']);
const accessAuthentication = Schema.Literals(['authenticated', 'unauthenticated']);
const publicDefinitionScope = accessScope.pick(['global', 'internal', 'privileged', 'public']);
const applicationAccessChoices = Schema.Literals([...publicDefinitionScope.literals, ...accessAuthentication.literals]);
// Java binary class names and public method names; reflection/existence requires the framework runtime.
const javaIdentifier = '[\\p{L}\\p{Nl}\\p{Sc}\\p{Pc}][\\p{L}\\p{Nl}\\p{Sc}\\p{Pc}\\p{Nd}\\p{Mn}\\p{Mc}\\p{Cf}]*';
const accessMethod = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(new RegExp(`^(?:${javaIdentifier}\\.)+${javaIdentifier}$`, 'u'), {
      message:
        'Expected a Java ClassName.methodName reference to a public static no-argument method returning AuraContext.Access.'
    })
  )
);
const accessSchema = <L extends readonly [string, ...string[]]>(choices: Schema.Literals<L>) =>
  commaSeparatedStrings.pipe(
    Schema.decodeTo(
      Schema.Array(
        Schema.Trim.pipe(
          Schema.decodeTo(
            Schema.Union([
              Schema.String.pipe(Schema.decode(SchemaTransformation.toLowerCase()), Schema.decodeTo(choices)),
              accessMethod
            ]).annotate({
              message: `Expected ${choices.literals.join(', ')} or a Java ClassName.methodName static method reference.`
            })
          )
        )
      )
    ),
    Schema.check(
      Schema.makeFilter(items => new Set(items.filter(Schema.is(accessScope))).size <= 1, {
        message: 'Access may specify only one scope (repeating the same scope is allowed).'
      })
    ),
    Schema.check(
      Schema.makeFilter(items => new Set(items.filter(Schema.is(accessAuthentication))).size <= 1, {
        message: 'Access cannot specify both authenticated and unauthenticated.'
      })
    ),
    Schema.check(
      Schema.makeFilter(items => items.filter(Schema.is(accessMethod)).length <= 1, {
        message: 'Access may specify at most one static method.'
      })
    ),
    Schema.check(
      Schema.makeFilter(items => !items.some(Schema.is(accessMethod)) || !items.some(Schema.is(accessScope)), {
        message: 'Access cannot combine a scope with a static method.'
      })
    ),
    Schema.annotate({
      description:
        'Case-insensitive scope tokens. On applications, optionally comma-separate one authentication token. Repeated identical tokens are allowed. Alternatively use a Java ClassName.methodName static method reference, optionally with application authentication. Authentication, internal scope and static methods require an internal namespace; privileged scope also permits privileged namespaces. Private scope is supported on attributes, events and methods. Method existence, signature and namespace restrictions require framework validation. The default scope depends on the namespace.'
    })
  );

// Aura references explicitly show comma strings and quoted array literals. Never evaluate JavaScript.
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-input-rich-text.html
const listSchema =
  (commaSeparated: boolean) =>
  <L extends readonly [string, ...string[]]>(choices: Schema.Literals<L>) => {
    const item = Schema.Trim.pipe(Schema.decodeTo(choices));
    return Schema.Union([
      choices.pipe(Schema.Array, auraLiteralSchema),
      commaSeparated ? commaSeparatedStrings.pipe(Schema.decodeTo(Schema.Array(item))) : item
    ]).annotate({
      message: `Expected a ${commaSeparated ? 'comma-separated list or ' : ''}quoted array of ${choices.literals.join(', ')}.`,
      description: 'A comma-separated list or a quoted array literal. Each item uses the documented vocabulary.'
    });
  };
const flexibility = Schema.Literals(['auto', 'shrink', 'no-shrink', 'grow', 'no-grow', 'no-flex']);
const richTextCategories = Schema.Literals([
  'FORMAT_FONT',
  'FORMAT_TEXT',
  'FORMAT_BODY',
  'ALIGN_TEXT',
  'INSERT_CONTENT',
  'REMOVE_FORMATTING'
]);
const richTextFormats = Schema.Literals([
  'font',
  'size',
  'bold',
  'italic',
  'underline',
  'strike',
  'list',
  'indent',
  'align',
  'link',
  'image',
  'clean',
  'table',
  'header',
  'color',
  'background',
  'code',
  'code-block',
  'script',
  'blockquote',
  'direction'
]);
const nameFields = Schema.Literals(['firstName', 'salutation', 'lastName', 'middleName', 'informalName', 'suffix']);
// Current Aura guide corrects the old catalog's PREVIOUS label and includes RESUME.
// https://developer.salesforce.com/docs/platform/aura-platform/guide/components-config-for-flow-screens-navigate-actions.html
const flowActions = Schema.Literals(['NEXT', 'BACK', 'PAUSE', 'RESUME', 'FINISH']);
// https://developer.salesforce.com/docs/platform/aura-platform/guide/components-config-for-app-builder-width-aware.html
const regionWidths = Schema.Literals(['SMALL', 'MEDIUM', 'LARGE', 'XLARGE']);

// Aura's StringToBooleanConverter uses Boolean.valueOf (case-insensitive true; everything else becomes false).
// Diagnose noncanonical true/false strings rather than silently allowing typos/numbers that coerce to false.
// Documented Boolean vocabulary: https://developer.salesforce.com/docs/atlas.en-us.lightning.meta/lightning/ref_attr_types_basic.htm
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-util/src/main/java/org/auraframework/util/type/converter/StringToBooleanConverter.java
const booleanChoices = Schema.Literals(['true', 'false']);
const booleanSchema = Schema.String.pipe(
  Schema.decode(SchemaTransformation.toLowerCase()),
  Schema.decodeTo(Schema.Literals(['true', 'false']).transform([true, false]))
).annotate({
  message: `Expected ${booleanChoices.literals.join(', ')} (case-insensitive boolean literal).`
});

export const attributeValueRules = [
  ...attributeEnums,
  // ContainerTagHandler defaults both flags false; Attribute/Event/Method allow private, Application allows auth.
  // https://github.com/forcedotcom/aura/tree/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/root/parser/handler
  ...['attribute', 'event', 'method'].map(name =>
    attributeRule(`aura:${name}`, 'access', accessSchema(accessScope), accessScope)
  ),
  ...['component', 'interface'].map(name =>
    attributeRule(`aura:${name}`, 'access', accessSchema(publicDefinitionScope), publicDefinitionScope)
  ),
  attributeRule('aura:application', 'access', accessSchema(applicationAccessChoices), applicationAccessChoices),
  ...['button', 'buttonIcon'].flatMap(name =>
    ['ariaAtomic', 'ariaExpanded'].map(attribute => {
      // Native ARIA explicitly includes undefined for expanded (unlike Boolean or aria-atomic).
      // https://www.w3.org/TR/wai-aria-1.2/#aria-expanded
      const choices = Schema.Literals([
        ...booleanChoices.literals,
        ...(attribute === 'ariaExpanded' ? (['undefined'] as const) : [])
      ]);
      const description =
        attribute === 'ariaExpanded'
          ? 'Indicates whether a controlled grouping element is expanded or collapsed. The native ARIA undefined state means this element does not control an expandable group.'
          : 'Indicates whether assistive technology presents the entire changed region or only the updated parts.';
      return attributeRule(
        `lightning:${name}`,
        attribute,
        Schema.String.pipe(Schema.decode(SchemaTransformation.toLowerCase()), Schema.decodeTo(choices)).annotate({
          description
        }),
        choices
      );
    })
  ),
  attributeRule('lightning:layoutItem', 'flexibility', listSchema(true)(flexibility), flexibility),
  attributeRule(
    'lightning:inputRichText',
    'disabledCategories',
    listSchema(true)(richTextCategories),
    richTextCategories
  ),
  attributeRule('lightning:inputRichText', 'formats', listSchema(false)(richTextFormats), richTextFormats),
  attributeRule('lightning:inputName', 'fieldsToDisplay', listSchema(false)(nameFields), nameFields),
  attributeRule('lightning:availableForFlowScreens', 'availableActions', listSchema(true)(flowActions), flowActions),
  attributeRule(
    'lightning:flexipageRegionInfo',
    'width',
    Schema.String.pipe(Schema.decode(SchemaTransformation.toUpperCase()), Schema.decodeTo(regionWidths)).annotate({
      description:
        'Read-only region width. Current Aura documentation includes Xlarge and uses both title-case descriptions and uppercase examples; both are accepted.'
    }),
    regionWidths
  ),
  ...formattedAttributeSchemas.map(item =>
    attributeRule(item.tag, item.attribute, item.schema, 'choices' in item ? item.choices : undefined)
  ),
  ...definitionNameSchemas.map(({ tag, attribute, schema }) => attributeRule(tag, attribute, schema)),
  attributeRule(
    'lightning:openFiles',
    'recordIds',
    auraBasicArraySchema(Schema.String).pipe(
      Schema.check(
        Schema.isMinLength(1, {
          message: 'recordIds must contain at least one record ID.'
        })
      )
    )
  ),
  ...structuredAttributeSchemas.map(({ tag, attribute, schema }) => attributeRule(tag, attribute, schema)),
  ...mapAttributeSchemas.map(({ tag, attribute, schema }) => attributeRule(tag, attribute, schema)),
  ...selectOptionsSchemas.map(({ tag, attribute, schema }) => attributeRule(tag, attribute, schema)),
  ...['lightning:datatable', 'lightning:treeGrid'].map(tag =>
    attributeRule(
      tag,
      'columns',
      tableColumnsSchema(
        (component, attribute, value, literals) =>
          attributeValueRule(component, attribute, literals)?.error(value) ?? Option.none()
      )(tag)
    )
  ),
  attributeRule('aura:dependency', 'type', auraResourceTypesSchema, auraResourceTypeChoices),
  ...Object.entries(attributeCatalog).flatMap(([tag, metadata]) =>
    metadata.attributes.flatMap(attribute => {
      const schema = attribute.type.toLowerCase() === 'date' ? auraDateLiteral : numericAttributeSchema(tag, attribute);
      return isNotUndefined(schema) ? [attributeRule(tag, attribute.name, schema)] : [];
    })
  ),
  ...Object.entries(attributeCatalog).flatMap(([tag, metadata]) =>
    metadata.attributes
      .filter(attribute => attribute.type.toLowerCase() === 'boolean')
      .map(attribute =>
        attributeRule(
          tag,
          attribute.name,
          booleanSchema.annotate({ description: attribute.description ?? undefined }),
          booleanChoices
        )
      )
  )
];

const attributeRulesByKey = new Map(
  attributeValueRules.map(rule => [`${rule.tag.toLowerCase()}.${rule.attribute}`, rule])
);

// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-dynamic-icon.html
// The catalog documents no exhaustive option set for ellie/waffle: never invent one or reject their options.
const dynamicIconOptions = [
  { type: 'eq', rule: enumeration('lightning:dynamicIcon', 'option', Schema.Literals(['play', 'stop'])) },
  { type: 'score', rule: enumeration('lightning:dynamicIcon', 'option', Schema.Literals(['positive', 'negative'])) },
  {
    type: 'strength',
    rule: enumeration('lightning:dynamicIcon', 'option', Schema.Literals(['-3', '-2', '-1', '0', '1', '2', '3']))
  },
  { type: 'trend', rule: enumeration('lightning:dynamicIcon', 'option', Schema.Literals(['neutral', 'up', 'down'])) }
];

const numericValue = (value: unknown) => (isNumber(value) ? value : isString(value) ? Number(value) : Number.NaN);
const withLiteralBounds =
  (literals: ReadonlyMap<string, string | undefined> | undefined) => (rule: ReturnType<typeof attributeRule>) => {
    const minimum = Schema.decodeUnknownOption(finiteDecimalLiteral)(literals?.get('min'));
    const maximum = Schema.decodeUnknownOption(finiteDecimalLiteral)(literals?.get('max'));
    if (Option.isNone(minimum) && Option.isNone(maximum)) return rule;
    const schema = rule.schema.pipe(
      Schema.check(
        Schema.makeFilter(
          (value: unknown) =>
            (rule.attribute !== 'value' && rule.attribute !== 'max') ||
            Option.isNone(minimum) ||
            numericValue(value) >= minimum.value,
          {
            message: `Expected a value greater than or equal to literal min=${literals?.get('min')}.`
          }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          (value: unknown) =>
            rule.attribute !== 'value' || Option.isNone(maximum) || numericValue(value) <= maximum.value,
          {
            message: `Expected a value less than or equal to literal max=${literals?.get('max')}.`
          }
        )
      ),
      Schema.annotate({ description: rule.documentation })
    );
    return attributeRule(rule.tag, rule.attribute, schema);
  };

const withNumberFormatDigitBounds =
  (literals: ReadonlyMap<string, string | undefined> | undefined) => (rule: ReturnType<typeof attributeRule>) => {
    const minimumName =
      rule.attribute === 'maximumSignificantDigits'
        ? 'minimumSignificantDigits'
        : rule.attribute === 'maximumFractionDigits' &&
            literals?.has('minimumSignificantDigits') !== true &&
            literals?.has('maximumSignificantDigits') !== true
          ? 'minimumFractionDigits'
          : undefined;
    if (isUndefined(minimumName)) return rule;
    const minimum = Schema.decodeUnknownOption(integerLiteral)(literals?.get(minimumName));
    if (Option.isNone(minimum)) return rule;
    return attributeRule(
      rule.tag,
      rule.attribute,
      rule.schema.pipe(
        Schema.check(
          Schema.makeFilter((value: unknown) => numericValue(value) >= minimum.value, {
            message: `Expected a value greater than or equal to literal ${minimumName}=${minimum.value}.`
          })
        ),
        Schema.annotate({ description: rule.documentation })
      )
    );
  };

/** Reuse declared primitive contracts for defaults and locally resolved aura:set targets. */
export const declaredAttributeLiteralRule =
  (type: string | undefined) =>
  (tag: string, attribute: string): ReturnType<typeof attributeRule> | undefined => {
    const normalizedType = type?.toLowerCase();
    if (isUndefined(normalizedType)) return undefined;
    if (normalizedType.endsWith('[]')) {
      const element = normalizedType.slice(0, -2);
      const scalar =
        element === 'string'
          ? Schema.String
          : element === 'object'
            ? Schema.Unknown
            : declaredAttributeLiteralRule(element)(tag, attribute)?.schema;
      return isUndefined(scalar) ? undefined : attributeRule(tag, attribute, auraBasicArraySchema(scalar));
    }
    const schema =
      normalizedType === 'boolean'
        ? booleanSchema
        : normalizedType === 'date' || normalizedType === 'datetime'
          ? auraDateLiteral
          : auraNumericLiteralSchemas.get(normalizedType);
    return isNotUndefined(schema)
      ? attributeRule(tag, attribute, schema, normalizedType === 'boolean' ? booleanChoices : undefined)
      : undefined;
  };

const withLiteralRelations =
  (literals: ReadonlyMap<string, string | undefined> | undefined, contextComplete = true) =>
  (rule: ReturnType<typeof attributeRule>) => {
    const variantSchema = attributeRulesByKey.get('lightning:buttonicon.variant');
    const defaultVariant = isUndefined(variantSchema)
      ? undefined
      : Option.fromUndefinedOr(AST.resolveAt<unknown>('default')(variantSchema.schema.ast)).pipe(
          Option.filter(isString),
          Option.getOrUndefined
        );
    const variant = literals?.has('variant') === true ? literals.get('variant') : defaultVariant;
    const validVariant = variantSchema?.isValid(variant) === true ? variant : undefined;
    const schema = refineLiteralRelations(
      rule.tag,
      rule.attribute,
      literals,
      validVariant,
      contextComplete
    )(rule.schema);
    return schema === rule.schema
      ? rule
      : attributeRule(rule.tag, rule.attribute, schema, rule.values.length > 0 ? { literals: rule.values } : undefined);
  };

export const attributeValueRule = (
  tag: string,
  attribute: string,
  literals?: ReadonlyMap<string, string | undefined>,
  parentTag?: string,
  contextComplete = true
): ReturnType<typeof attributeRule> | undefined => {
  const normalizedTag = tag.toLowerCase();
  const type = literals?.get('type')?.toLowerCase();
  const targetAttribute = literals?.get('attribute');
  if (
    normalizedTag === 'force:showtoast' &&
    attribute === 'messageTemplate' &&
    isString(literals?.get('messageTemplate'))
  )
    return withLiteralRelations(literals, contextComplete)(attributeRule(tag, attribute, Schema.String));
  if (
    normalizedTag === 'forcecommunity:analyticsinteractiongtag' &&
    attribute === 'event' &&
    literals?.get('event') === 'timing_complete'
  )
    return withLiteralRelations(literals, contextComplete)(attributeRule(tag, attribute, Schema.String));
  if (
    ['lightning:datatable', 'lightning:treegrid'].includes(normalizedTag) &&
    attribute === 'columns' &&
    isNotUndefined(literals)
  )
    return attributeRule(
      tag,
      attribute,
      tableColumnsSchema(
        (component, name, value, typeLiterals) =>
          attributeValueRule(component, name, typeLiterals)?.error(value) ?? Option.none()
      )(tag, literals)
    );
  if (
    ['forcecommunity:wavedashboard', 'wave:wavedashboard'].includes(normalizedTag) &&
    attribute === 'developerName' &&
    attributeRulesByKey.get(`${normalizedTag}.dashboardId`)?.isValid(literals?.get('dashboardId')) === true
  )
    return attributeRule(
      tag,
      attribute,
      Schema.String.pipe(
        Schema.check(
          Schema.makeFilter(() => false, {
            message: 'Supply dashboardId or developerName, not both as literal values.'
          })
        )
      )
    );
  if (normalizedTag === 'lightning:map' && attribute === 'mapMarkers' && literals?.has('center') === true)
    return attributeRule(tag, attribute, mapMarkersLiteral(literals.get('center')));
  const selection = selectOptionValueSchema(tag, attribute, literals);
  if (isNotUndefined(selection)) return attributeRule(tag, attribute, selection);
  if (normalizedTag === 'lightning:dynamicicon' && attribute === 'option')
    return dynamicIconOptions.find(item => item.type === literals?.get('type'))?.rule;
  if (
    normalizedTag === 'aura:set' &&
    attribute === 'value' &&
    isNotUndefined(parentTag) &&
    isNotUndefined(targetAttribute)
  )
    return attributeValueRule(parentTag, targetAttribute);
  if (normalizedTag === 'aura:attribute' && attribute === 'default' && isNotUndefined(type)) {
    return declaredAttributeLiteralRule(type)(tag, attribute);
  }
  if (normalizedTag === 'lightning:input' && isNotUndefined(type)) {
    const schema = ['number', 'range'].includes(type)
      ? finiteDecimalLiteral
      : ['date', 'datetime'].includes(type)
        ? isoDateTimeLiteral
        : type === 'time'
          ? auraTimeLiteral
          : undefined;
    if (['min', 'max', 'value'].includes(attribute) && isNotUndefined(schema)) {
      const inputRule = attributeRule(tag, attribute, schema);
      return ['number', 'range'].includes(type)
        ? withLiteralBounds(literals)(inputRule)
        : withLiteralRelations(literals, contextComplete)(inputRule);
    }
    if (attribute === 'step' && ['number', 'range'].includes(type)) return attributeRule(tag, attribute, stepLiteral);
  }
  const rule = attributeRulesByKey.get(`${normalizedTag}.${attribute}`);
  if (isNotUndefined(rule) && normalizedTag === 'lightning:formattednumber')
    return withNumberFormatDigitBounds(literals)(rule);
  if (
    isNotUndefined(rule) &&
    normalizedTag === 'lightning:layoutitem' &&
    ['smallDeviceSize', 'mediumDeviceSize', 'largeDeviceSize'].includes(attribute)
  )
    return attributeRule(
      tag,
      attribute,
      rule.schema.pipe(
        Schema.check(
          Schema.makeFilter(() => !contextComplete || isUndefined(literals) || literals.has('size'), {
            message:
              'Device-specific sizes require size on the same layout item, directly or through its aura:set child.'
          })
        ),
        Schema.annotate({ description: rule.documentation })
      )
    );
  // Slider values outside min/max are explicitly documented to clamp, not become authoring errors.
  return isUndefined(rule) ? undefined : withLiteralRelations(literals, contextComplete)(rule);
};

export const attributeValueDocumentation = (tag: string, attribute: string) =>
  Option.fromNullishOr(attributeValueRule(tag, attribute)?.documentation).pipe(
    Option.filter(Schema.is(Schema.NonEmptyString)),
    Option.getOrUndefined
  );
