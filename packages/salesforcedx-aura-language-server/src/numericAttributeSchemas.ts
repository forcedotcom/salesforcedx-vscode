/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { CatalogAttribute } from './attributeCatalog';
import * as Either from 'effect/Either';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as AST from 'effect/SchemaAST';

// Canonical, nonlocalized markup literals. The framework's localized Integer converter also truncates floats;
// as with Boolean typo coercion, that is not the documented Integer contract we diagnose against.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/java/type/converter/LocalizedStringToIntegerConverter.java
export const integerLiteral = Schema.String.pipe(
  Schema.pattern(/^[+-]?\d+$/, { message: () => 'Expected a signed base-10 integer (no fraction or exponent).' }),
  Schema.compose(Schema.NumberFromString),
  Schema.between(-2_147_483_648, 2_147_483_647, {
    message: () => 'Expected a 32-bit integer (-2147483648 through 2147483647).'
  }),
  Schema.annotations({
    description: 'A signed base-10 32-bit integer (-2147483648 through 2147483647), without a fraction or exponent.'
  })
);

// BigDecimal accepts a sign, decimal point and exponent, but not Infinity/NaN/hex or locale grouping.
// Keep the encoded string: converting arbitrary-precision Decimal to JS Number loses valid magnitudes/precision.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/java/type/converter/LocalizedStringToBigDecimalConverter.java
// Scale limits: https://github.com/openjdk/jdk/blob/jdk-21-ga/src/java.base/share/classes/java/math/BigDecimal.java
const decimal = Schema.String.pipe(
  Schema.pattern(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/, {
    message: () => 'Expected a base-10 decimal number, optionally with a sign or exponent.'
  }),
  Schema.filter(
    value => {
      const [coefficient, exponentText = '0'] = value.toLowerCase().split('e');
      if (exponentText.replace(/^[+-]?0*/, '').length > 10) return false;
      const exponent = BigInt(exponentText);
      const scale = BigInt(coefficient.split('.')[1]?.length ?? 0) - exponent;
      return scale >= -2_147_483_648n && scale <= 2_147_483_647n;
    },
    { message: () => 'Expected a Decimal scale within Java BigDecimal 32-bit limits.' }
  ),
  Schema.annotations({
    description:
      'A base-10 decimal number, optionally with a sign or exponent. Locale grouping, NaN and Infinity are not decimal literals.'
  })
);
export const finiteDecimalLiteral = decimal.pipe(Schema.compose(Schema.NumberFromString), Schema.finite());
const positiveDecimalLiteral = finiteDecimalLiteral.pipe(
  Schema.positive({ message: () => 'Expected a positive decimal number.' })
);
// https://html.spec.whatwg.org/multipage/input.html#attr-input-step
export const stepLiteral = Schema.Union(Schema.Literal('any'), positiveDecimalLiteral).annotations({
  description: 'A positive finite decimal step, or any for unconstrained native input granularity.'
});

/** Declared Aura scalar types, also used for statically typed attribute defaults. */
export const auraNumericLiteralSchemas = new Map<string, Schema.Schema.AnyNoContext>([
  ['integer', integerLiteral],
  ['decimal', decimal],
  ['double', finiteDecimalLiteral],
  [
    'long',
    Schema.String.pipe(
      Schema.pattern(/^[+-]?\d+$/, { message: () => 'Expected a signed base-10 integer.' }),
      Schema.compose(Schema.BigInt),
      Schema.betweenBigInt(-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n, {
        message: () => 'Expected a signed 64-bit Long (-9223372036854775808 through 9223372036854775807).'
      })
    )
  ]
]);
const boundedInteger = (minimum: number, maximum: number) =>
  integerLiteral.pipe(
    Schema.between(minimum, maximum, {
      message: () => `Expected an integer from ${minimum} through ${maximum}.`
    }),
    Schema.annotations({ description: `An integer from ${minimum} through ${maximum}, inclusive.` })
  );
const boundedDecimal = (minimum: number, maximum: number) =>
  decimal.pipe(
    Schema.compose(Schema.NumberFromString),
    Schema.between(minimum, maximum, {
      message: () => `Expected a number from ${minimum} through ${maximum}.`
    }),
    Schema.annotations({ description: `A decimal number from ${minimum} through ${maximum}, inclusive.` })
  );

// Property-specific constraints come from the Aura reference/catalog, never inferred from a property name.
const overrides = new Map<string, Schema.Schema<number, string>>([
  ['lightning:map.zoomLevel', boundedInteger(1, 22)],
  ['lightning:recordForm.columns', integerLiteral],
  ...(['maximumFractionDigits', 'minimumFractionDigits'] as const).map(
    name =>
      [
        `lightning:formattedNumber.${name}`,
        integerLiteral.pipe(
          Schema.nonNegative(),
          Schema.filter(value => Either.isRight(Either.try(() => new Intl.NumberFormat('en-US', { [name]: value }))), {
            message: () => 'Expected a fraction-digit count supported by the active Intl.NumberFormat implementation.'
          }),
          Schema.annotations({
            description:
              'A nonnegative fraction-digit count supported by the active Intl.NumberFormat implementation, not the significant-digit range.'
          })
        )
      ] as const
  ),
  ...['largeDeviceSize', 'mediumDeviceSize', 'smallDeviceSize', 'size'].map(
    name => [`lightning:layoutItem.${name}`, boundedInteger(1, 12)] as const
  ),
  ...['maximumSignificantDigits', 'minimumSignificantDigits', 'minimumIntegerDigits'].map(
    name => [`lightning:formattedNumber.${name}`, boundedInteger(1, 21)] as const
  ),
  ['lightning:progressRing.value', boundedInteger(0, 100)],
  ['lightning:datatable.wrapTextMaxLines', integerLiteral.pipe(Schema.greaterThanOrEqualTo(1))],
  ['lightning:listView.rows', integerLiteral.pipe(Schema.lessThanOrEqualTo(50))],
  ['forceCommunity:analyticsInteraction.eventValue', integerLiteral.pipe(Schema.positive())],
  ...['formattedAddress', 'formattedLocation', 'inputLocation'].flatMap(name => [
    [`lightning:${name}.latitude`, boundedDecimal(-90, 90)] as const,
    [`lightning:${name}.longitude`, boundedDecimal(-180, 180)] as const
  ])
]);

/** Select numeric contracts from corrected catalog types and documented per-property constraints. */
export const numericAttributeSchema = (
  tag: string,
  attribute: Pick<CatalogAttribute, 'name' | 'type' | 'description'>
) => {
  const schema =
    (tag === 'lightning:slider' && attribute.name === 'step' ? stepLiteral : undefined) ??
    (tag.startsWith('lightning:') && attribute.name === 'tabindex'
      ? integerLiteral.pipe(
          Schema.compose(Schema.Literal(-1, 0)),
          Schema.annotations({
            description: 'Tab order: 0 participates in sequential navigation; -1 permits only programmatic focus.'
          })
        )
      : undefined) ??
    overrides.get(`${tag}.${attribute.name}`) ??
    auraNumericLiteralSchemas.get(attribute.type.toLowerCase());
  return schema?.annotations({
    description: [attribute.description, Option.getOrUndefined(AST.getDescriptionAnnotation(schema.ast))]
      .filter(Schema.is(Schema.NonEmptyString))
      .join('\n\n')
  });
};
