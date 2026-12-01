/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isString } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as AST from 'effect/SchemaAST';

const enumeration = <L extends readonly [string, ...string[]]>(
  tag: string,
  attribute: string,
  schema: Schema.Literal<L>
) => ({
  tag,
  attribute,
  schema,
  values: schema.literals,
  isValid: Schema.is(schema),
  normalize: (value: string) => (tag === 'aura:event' && attribute === 'type' ? value.toUpperCase() : value),
  code:
    tag === 'aura:event' && attribute === 'type'
      ? 'aura-event-type'
      : tag === 'lightning:formattedNumber' && attribute === 'style'
        ? 'aura-formatted-number-style'
        : 'aura-attribute-value',
  documentation: [
    Option.getOrUndefined(AST.getDescriptionAnnotation(schema.ast)),
    `Allowed values: ${schema.literals.map(value => `\`${value}\``).join(', ')}.`,
    Option.map(AST.getDefaultAnnotation(schema.ast), value => `Default: \`${String(value)}\`.`).pipe(
      Option.getOrUndefined
    )
  ]
    .filter(isString)
    .join('\n\n')
});

const fieldVariant = Schema.Literal('standard', 'label-inline', 'label-hidden', 'label-stacked').annotations({
  description:
    'Changes label placement. A hidden label remains available to assistive technology; inline aligns the label horizontally; stacked places it above the field.'
});
const standardFieldVariant = fieldVariant.annotations({ default: 'standard' });
const density = Schema.Literal('compact', 'comfy', 'auto').annotations({
  description:
    'Controls field and label arrangement. Compact places labels beside fields; comfy places them above fields. Auto uses Display Density and form width.',
  default: 'auto'
});
const buttonType = Schema.Literal('button', 'reset', 'submit').annotations({
  default: 'button',
  description: 'The HTML button behavior.'
});
const iconSize = Schema.Literal('xx-small', 'x-small', 'small', 'medium', 'large').annotations({
  default: 'medium',
  description: 'The size of the icon.'
});
const size = Schema.Literal('x-small', 'small', 'medium', 'large').annotations({
  description: 'The displayed size.'
});
const mediumSize = size.annotations({ default: 'medium' });
const support = Schema.Literal('PROTO', 'DEPRECATED', 'BETA', 'GA').annotations({ description: 'The support level.' });
const whitespace = Schema.Literal('preserve', 'optimize').annotations({
  default: 'optimize',
  description: 'Preserves or removes unnecessary markup whitespace.'
});
const numericDatePart = Schema.Literal('numeric', '2-digit');
const namedDatePart = Schema.Literal('narrow', 'short', 'long');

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
    Schema.Literal('COMPONENT', 'APPLICATION', 'VALUE').annotations({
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
    Schema.Literal('client', 'server', 'auto').annotations({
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
    'combobox',
    'radioGroup',
    'textarea'
  ].map(name => enumeration(`lightning:${name}`, 'variant', standardFieldVariant)),
  enumeration(
    'lightning:inputField',
    'variant',
    fieldVariant.annotations({
      description:
        'Changes label placement. When omitted, the parent form density determines label placement. Hidden labels remain accessible to assistive technology.'
    })
  ),
  enumeration(
    'lightning:input',
    'type',
    Schema.Literal(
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
    ).annotations({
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
      Schema.Literal('assertive', 'polite', 'off').annotations({
        description: 'Indicates how assistive technologies announce button updates.'
      })
    )
  ),
  ...['path', 'picklistPath'].map(name =>
    enumeration(
      `lightning:${name}`,
      'variant',
      Schema.Literal('linear', 'non-linear').annotations({
        default: 'linear',
        description:
          'Changes path appearance. Completed steps show a checkmark in a linear path and the step name in a non-linear path.'
      })
    )
  ),
  enumeration(
    'force:showToast',
    'type',
    Schema.Literal('error', 'warning', 'success', 'info', 'other').annotations({
      default: 'other',
      description: 'The toast type. The default looks informational but has no icon unless key specifies one.'
    })
  ),
  enumeration(
    'force:recordData',
    'mode',
    Schema.Literal('VIEW', 'EDIT').annotations({
      default: 'VIEW',
      description: 'The mode in which to load the record.'
    })
  ),
  enumeration(
    'lightning:map',
    'listView',
    Schema.Literal('visible', 'hidden', 'auto').annotations({
      default: 'auto',
      description:
        'Shows or hides the locations list. Auto shows the list only when multiple markers are present. Invalid values hide the list.'
    })
  ),
  enumeration(
    'forceChatter:publisher',
    'context',
    Schema.Literal('RECORD', 'GLOBAL').annotations({
      description: 'Case-sensitive publisher context: a record feed or all other feed types respectively.'
    })
  ),
  enumeration(
    'lightning:button',
    'iconPosition',
    Schema.Literal('left', 'right').annotations({
      default: 'left',
      description: 'The icon position relative to the body.'
    })
  ),
  enumeration(
    'lightning:button',
    'variant',
    Schema.Literal(
      'base',
      'neutral',
      'brand',
      'brand-outline',
      'destructive',
      'destructive-text',
      'inverse',
      'success'
    ).annotations({ default: 'neutral', description: 'Changes the button appearance.' })
  ),
  enumeration(
    'wave:discoverResponse',
    'type',
    Schema.Literal('dashboard').annotations({ description: 'The Analytics asset type.' })
  ),
  enumeration(
    'wave:update',
    'type',
    Schema.Literal('dashboard').annotations({ description: 'The Analytics asset type.' })
  ),
  enumeration(
    'lightning:input',
    'dateStyle',
    Schema.Literal('short', 'medium', 'long').annotations({
      default: 'medium',
      description: 'Locale-specific date display style for date and datetime inputs. Has no effect on mobile devices.'
    })
  ),
  enumeration(
    'lightning:input',
    'timeStyle',
    Schema.Literal('short', 'medium', 'long').annotations({
      default: 'short',
      description:
        'Time display style for time and datetime inputs. Medium and long currently look the same. Has no effect on mobile devices.'
    })
  ),
  enumeration(
    'lightning:input',
    'formatter',
    Schema.Literal('decimal', 'percent', 'percent-fixed', 'currency').annotations({
      description: 'The formatter for number input.'
    })
  ),
  enumeration(
    'force:showToast',
    'mode',
    Schema.Literal('pester', 'sticky', 'dismissible').annotations({
      default: 'dismissible',
      description: 'Controls toast dismissal. The default displays a close button.'
    })
  ),
  enumeration(
    'lightning:layoutItem',
    'alignmentBump',
    Schema.Literal('left', 'top', 'right', 'bottom').annotations({
      description: 'The direction to bump adjacent layout items.'
    })
  ),
  enumeration(
    'lightning:layoutItem',
    'padding',
    Schema.Literal(
      'horizontal-small',
      'horizontal-medium',
      'horizontal-large',
      'around-small',
      'around-medium',
      'around-large'
    ).annotations({ description: 'Padding on the horizontal sides or all sides of the container.' })
  ),
  enumeration('lightning:avatar', 'size', mediumSize),
  enumeration(
    'lightning:layout',
    'horizontalAlign',
    Schema.Literal('center', 'space', 'spread', 'end').annotations({
      description: 'How to distribute layout items horizontally.'
    })
  ),
  enumeration(
    'lightning:layout',
    'verticalAlign',
    Schema.Literal('start', 'center', 'end', 'stretch').annotations({
      description: 'How to distribute layout items vertically.'
    })
  ),
  enumeration(
    'lightning:layout',
    'pullToBoundary',
    Schema.Literal('small', 'medium', 'large').annotations({
      description: 'Pulls items to layout boundaries; corresponds to layout item padding.'
    })
  ),
  enumeration(
    'lightning:buttonIcon',
    'size',
    iconSize.annotations({
      description:
        'Button icon size. The largest size applies only to bare variants; the smallest applies only to non-bare variants.'
    })
  ),
  enumeration(
    'lightning:buttonIcon',
    'variant',
    Schema.Literal(
      'bare',
      'container',
      'brand',
      'border',
      'border-filled',
      'bare-inverse',
      'border-inverse'
    ).annotations({ default: 'border', description: 'Changes the button icon appearance.' })
  ),
  enumeration(
    'lightning:dynamicIcon',
    'type',
    Schema.Literal('ellie', 'eq', 'score', 'strength', 'trend', 'waffle').annotations({
      description: 'The Lightning Design System dynamic icon name.'
    })
  ),
  enumeration(
    'ui:message',
    'severity',
    Schema.Literal('message', 'confirm', 'info', 'warning', 'error').annotations({
      default: 'message',
      description: 'The message severity.'
    })
  ),
  enumeration(
    'lightning:progressIndicator',
    'type',
    Schema.Literal('base', 'path').annotations({ default: 'base', description: 'The visual pattern of the indicator.' })
  ),
  enumeration(
    'lightning:progressIndicator',
    'variant',
    Schema.Literal('base', 'shaded').annotations({
      default: 'base',
      description: 'Changes base-type appearance. Shaded adds a light gray border to step indicators.'
    })
  ),
  enumeration(
    'lightning:formattedName',
    'format',
    Schema.Literal('short', 'medium', 'long').annotations({ default: 'long', description: 'Name display format.' })
  ),
  enumeration(
    'lightning:outputField',
    'variant',
    Schema.Literal('standard', 'label-hidden').annotations({
      default: 'standard',
      description: 'Changes output appearance.'
    })
  ),
  enumeration(
    'forceCommunity:analyticsInteraction',
    'hitType',
    Schema.Literal('event', 'social', 'exception', 'timing').annotations({ description: 'The interaction hit type.' })
  ),
  enumeration(
    'lightning:tabset',
    'variant',
    Schema.Literal('default', 'scoped', 'vertical').annotations({ description: 'Changes tabset appearance.' })
  ),
  enumeration(
    'force:recordView',
    'type',
    Schema.Literal('FULL').annotations({ default: 'FULL', description: 'The record display layout.' })
  ),
  enumeration('lightning:progressBar', 'size', mediumSize),
  enumeration(
    'lightning:progressBar',
    'variant',
    Schema.Literal('base', 'circular').annotations({ description: 'Changes progress bar appearance.' })
  ),
  enumeration(
    'lightning:recordForm',
    'layoutType',
    Schema.Literal('Compact', 'Full').annotations({
      description: 'The form layout. Creating records requires the full layout.'
    })
  ),
  enumeration(
    'lightning:recordForm',
    'mode',
    Schema.Literal('view', 'edit', 'readonly').annotations({
      description:
        'Interaction and display style. Without a record ID the default creates a record; with an ID the default displays editable field values.'
    })
  ),
  enumeration(
    'lightning:buttonStateful',
    'variant',
    Schema.Literal('brand', 'destructive', 'inverse', 'neutral', 'success', 'text').annotations({
      default: 'neutral',
      description: 'Changes button appearance.'
    })
  ),
  enumeration(
    'lightning:card',
    'variant',
    Schema.Literal('base', 'narrow').annotations({ default: 'base', description: 'Changes card appearance.' })
  ),
  enumeration(
    'lightning:availableForChatterExtensionRenderer',
    'variant',
    Schema.Literal('FEED', 'PREVIEW').annotations({
      default: 'FEED',
      description: 'The location where the extension is rendered.'
    })
  ),
  enumeration('lightning:buttonMenu', 'iconSize', iconSize),
  enumeration(
    'lightning:buttonMenu',
    'menuAlignment',
    Schema.Literal('auto', 'left', 'center', 'right', 'bottom-left', 'bottom-center', 'bottom-right').annotations({
      default: 'left',
      description: 'Menu alignment relative to the button. Auto uses available space.'
    })
  ),
  enumeration(
    'lightning:buttonMenu',
    'variant',
    Schema.Literal('bare', 'container', 'border', 'border-filled', 'bare-inverse', 'border-inverse').annotations({
      default: 'border',
      description: 'Changes button appearance.'
    })
  ),
  enumeration(
    'lightning:formattedNumber',
    'currencyDisplayAs',
    Schema.Literal('symbol', 'code', 'name').annotations({
      default: 'symbol',
      description: 'How currency is displayed.'
    })
  ),
  enumeration(
    'lightning:formattedNumber',
    'style',
    Schema.Literal('decimal', 'currency', 'percent').annotations({
      default: 'decimal',
      description: 'The number formatting style.'
    })
  ),
  enumeration(
    'lightning:spinner',
    'size',
    Schema.Literal('small', 'medium', 'large').annotations({ default: 'medium', description: 'The spinner size.' })
  ),
  enumeration(
    'lightning:spinner',
    'variant',
    Schema.Literal('base', 'brand', 'inverse').annotations({
      default: 'base',
      description: 'Changes spinner appearance.'
    })
  ),
  enumeration(
    'lightning:inputRichText',
    'variant',
    Schema.Literal('bottom-toolbar').annotations({ description: 'Displays the toolbar below the text box.' })
  ),
  enumeration(
    'lightning:datatable',
    'defaultSortDirection',
    Schema.Literal('asc', 'desc').annotations({
      default: 'asc',
      description: 'The default sorting direction on an unsorted column.'
    })
  ),
  enumeration(
    'lightning:datatable',
    'sortedDirection',
    Schema.Literal('asc', 'desc').annotations({
      description: 'The sorting direction. Sort the data using the onsort handler.'
    })
  ),
  enumeration(
    'lightning:helptext',
    'iconVariant',
    Schema.Literal('bare', 'inverse', 'warning', 'error').annotations({
      default: 'bare',
      description: 'Changes icon appearance.'
    })
  ),
  enumeration(
    'lightning:radioGroup',
    'type',
    Schema.Literal('radio', 'button').annotations({ default: 'radio', description: 'The radio group style.' })
  ),
  ...['day', 'hour', 'minute', 'second', 'year'].map(attribute =>
    enumeration('lightning:formattedDateTime', attribute, numericDatePart)
  ),
  ...['era', 'weekday'].map(attribute => enumeration('lightning:formattedDateTime', attribute, namedDatePart)),
  enumeration(
    'lightning:formattedDateTime',
    'month',
    Schema.Literal('numeric', '2-digit', 'narrow', 'short', 'long').annotations({
      description: 'Month display format.'
    })
  ),
  enumeration(
    'lightning:formattedDateTime',
    'timeZoneName',
    Schema.Literal('short', 'long').annotations({ description: 'Time zone display style: abbreviation or full name.' })
  ),
  enumeration(
    'lightning:progressRing',
    'direction',
    Schema.Literal('fill', 'drain').annotations({
      default: 'fill',
      description: 'Color flow from the top of the ring: clockwise or counterclockwise respectively.'
    })
  ),
  enumeration(
    'lightning:progressRing',
    'size',
    Schema.Literal('medium', 'large').annotations({ default: 'medium', description: 'The progress ring size.' })
  ),
  enumeration(
    'lightning:progressRing',
    'variant',
    Schema.Literal('base', 'active-step', 'warning', 'expired', 'base-autocomplete').annotations({
      default: 'base',
      description: 'Changes progress ring appearance.'
    })
  ),
  enumeration(
    'force:recordData',
    'layoutType',
    Schema.Literal('FULL', 'COMPACT').annotations({
      description: 'The layout to query. Specify layoutType and/or fields.'
    })
  ),
  enumeration('lightning:icon', 'size', iconSize),
  enumeration(
    'lightning:icon',
    'variant',
    Schema.Literal('inverse', 'success', 'warning', 'error').annotations({
      description: 'Changes utility icon appearance. Inverse implements white fill on dark backgrounds.'
    })
  ),
  enumeration(
    'lightning:buttonIconStateful',
    'size',
    Schema.Literal('xx-small', 'x-small', 'small', 'medium').annotations({
      default: 'medium',
      description: 'The button icon size.'
    })
  ),
  enumeration(
    'lightning:buttonIconStateful',
    'variant',
    Schema.Literal('border', 'border-filled', 'border-inverse').annotations({
      default: 'border',
      description: 'Changes button icon appearance.'
    })
  ),
  enumeration(
    'lightning:slider',
    'size',
    size.annotations({
      description: 'The input range size. Omitting a size uses the base appearance.'
    })
  ),
  enumeration(
    'lightning:slider',
    'type',
    Schema.Literal('horizontal', 'vertical').annotations({
      default: 'horizontal',
      description: 'The orientation of the input range.'
    })
  ),
  enumeration(
    'lightning:slider',
    'variant',
    Schema.Literal('standard', 'label-hidden').annotations({
      default: 'standard',
      description: 'Changes slider appearance.'
    })
  )
];

export const attributeEnum = (tag: string, attribute: string) =>
  attributeEnums.find(item => item.tag.toLowerCase() === tag.toLowerCase() && item.attribute === attribute);

export const attributeValueDocumentation = (tag: string, attribute: string) =>
  attributeEnum(tag, attribute)?.documentation;
