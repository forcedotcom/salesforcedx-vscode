/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { identity } from 'effect/Function';
import * as Option from 'effect/Option';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

const PositionSchema = Schema.Struct({ line: Schema.Number, character: Schema.Number });
const LocationSchema = Schema.Struct({
  uri: Schema.String,
  range: Schema.Struct({ start: PositionSchema, end: PositionSchema })
});

export const AttributeInfoSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  documentation: Schema.optional(Schema.NonEmptyString),
  type: Schema.optional(Schema.NonEmptyString),
  location: Schema.optional(LocationSchema)
});

export type AttributeInfo = Schema.Schema.Type<typeof AttributeInfoSchema>;

const optionalAttributeTextSchema = Schema.String.pipe(
  Schema.NullishOr,
  Schema.optional,
  Schema.decodeTo(Schema.NonEmptyString.pipe(Schema.optional), {
    decode: SchemaGetter.transformOptional(value => value.pipe(Option.filter(Schema.is(Schema.NonEmptyString)))),
    encode: SchemaGetter.transformOptional(identity)
  })
);

const AttributeInfoInputSchema = Schema.Struct({
  ...AttributeInfoSchema.fields,
  type: optionalAttributeTextSchema,
  documentation: optionalAttributeTextSchema
});

export const decodeAttributeInfo = Schema.decodeUnknownSync(AttributeInfoInputSchema);

/** Preserve historical Aura hover behavior: documentation is displayed only with a type. */
export const attributeMarkdown = (attribute: AttributeInfo): string => {
  const name = `* **${attribute.name}**`;
  if (isUndefined(attribute.type)) return name;
  const typed = `${name}: *${attribute.type}*`;
  return isUndefined(attribute.documentation) ? typed : `${typed} ${attribute.documentation}`;
};

const TagInfoSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  namespace: Schema.String,
  file: Schema.optional(Schema.String),
  type: Schema.Literals(['STANDARD', 'SYSTEM', 'CUSTOM']),
  lwc: Schema.Literal(false),
  attributes: Schema.Array(AttributeInfoSchema),
  documentation: Schema.optional(Schema.NonEmptyString)
});

export type TagInfo = Schema.Schema.Type<typeof TagInfoSchema>;

export const decodeTagInfo = Schema.decodeUnknownSync(
  Schema.Struct({ ...TagInfoSchema.fields, documentation: optionalAttributeTextSchema })
);

/** Whole-tag Aura documentation; rendering does not decode or mutate metadata. */
export const tagDocumentation = (tag: TagInfo): string =>
  [
    tag.documentation,
    tag.type === 'CUSTOM'
      ? undefined
      : `[View in Component Library](https://developer.salesforce.com/docs/component-library/bundle/${tag.name})`,
    '### Attributes',
    ...tag.attributes.map(attributeMarkdown)
  ]
    .filter(isNotUndefined)
    .join('\n\n');
