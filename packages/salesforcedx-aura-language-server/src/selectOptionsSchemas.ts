/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaTransformation from 'effect/SchemaTransformation';
import { auraLiteralSchema } from './auraLiteralSchemas';
import { commaSeparatedStrings } from './formattedAttributeSchemas';

// Label/value pairs are documented by each Aura input, not inferred for arbitrary List/Object[] properties.
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-combobox.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-dual-listbox.html
const optionValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);
const option = Schema.Struct({
  label: Schema.String,
  value: optionValue,
  description: Schema.optional(Schema.String),
  iconName: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean)
});
const options = option.pipe(Schema.Array, auraLiteralSchema);
const decodeOptions = Schema.decodeUnknownOption(options);
const selectedValues = Schema.Union([optionValue.pipe(Schema.Array, auraLiteralSchema), commaSeparatedStrings]);
const legacyBoolean = Schema.Union([
  Schema.Boolean,
  Schema.String.pipe(
    Schema.decode(SchemaTransformation.toLowerCase()),
    Schema.decodeTo(Schema.Literals(['true', 'false']).transform([true, false]))
  )
]);
// ui:inputSelectHelper.updateOptionElement: label is optional (defaults to value); public examples use selected:'true'.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-components/src/main/components/ui/inputSelect/inputSelectHelper.js
const uiOptions = Schema.Struct({
  value: optionValue,
  label: Schema.optional(Schema.String),
  class: Schema.optional(Schema.String),
  selected: Schema.optional(legacyBoolean),
  disabled: Schema.optional(legacyBoolean)
}).pipe(Schema.Array, auraLiteralSchema);

export const selectOptionsSchemas = [
  { tag: 'ui:inputSelect', attribute: 'options', schema: uiOptions },
  ...['checkboxGroup', 'dualListbox', 'inputName', 'combobox', 'radioGroup'].map(name => ({
    tag: `lightning:${name}`,
    attribute: 'options',
    schema: options
  })),
  ...['countryOptions', 'provinceOptions'].map(attribute => ({
    tag: 'lightning:inputAddress',
    attribute,
    schema: options
  }))
];

/** Membership is checked only when the entire options list is a valid static literal. */
export const selectOptionValueSchema = (
  tag: string,
  attribute: string,
  literals?: ReadonlyMap<string, string | undefined>
) => {
  const selection =
    ['lightning:combobox', 'lightning:radioGroup'].includes(tag) && attribute === 'value'
      ? 'one'
      : (tag === 'lightning:checkboxGroup' && attribute === 'value') ||
          (tag === 'lightning:dualListbox' && ['value', 'values', 'requiredOptions'].includes(attribute))
        ? 'many'
        : undefined;
  if (isUndefined(selection)) return undefined;
  const choices = decodeOptions(literals?.get('options'));
  if (Option.isNone(choices)) return undefined;
  const values = new Set(choices.value.map(item => String(item.value)));
  return selection === 'one'
    ? Schema.String.pipe(
        Schema.check(
          Schema.makeFilter(value => values.has(value), {
            message: 'Expected a value present in the literal options list.'
          })
        )
      )
    : selectedValues.pipe(
        Schema.check(
          Schema.makeFilter(items => items.every(item => values.has(String(item))), {
            message: 'Every selected value must be present in the literal options list.'
          })
        )
      );
};
