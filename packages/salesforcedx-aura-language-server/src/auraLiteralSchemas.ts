/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isBoolean, isNotUndefined, isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import * as SchemaIssue from 'effect/SchemaIssue';
import { auraLiteralContentStart, normalizeAuraLiteral } from './auraLiteralDecoder';
import { avatarFallbackIconDescriptor, avatarVariant, openIconDescriptor } from './formattedAttributeSchemas';

/** Non-executable Aura JSON/object/array literals; native JSON parsing owns syntax validation. */
export const auraLiteralSchema = <A, I>(schema: Schema.Codec<A, I>) =>
  Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect(source =>
        normalizeAuraLiteral(source).pipe(
          Result.mapError(message => new SchemaIssue.InvalidValue({ message }, source)),
          Effect.fromResult
        )
      ),
      encode: SchemaGetter.passthrough()
    }),
    Schema.decodeTo(Schema.fromJsonString(schema))
  );

/** Basic arrays share the lexer; quote numeric lexemes before JSON decoding so Long/Decimal never lose precision. */
export const auraBasicArraySchema = (scalar: Schema.Decoder<unknown>) =>
  Schema.String.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect(source =>
        auraLiteralContentStart(source).pipe(
          Result.mapError(message => new SchemaIssue.InvalidValue({ message }, source)),
          Result.flatMap(start =>
            start === source.length && source.length > 0
              ? Result.fail(
                  new SchemaIssue.InvalidValue(
                    { message: 'Expected array data, not only whitespace/comments.' },
                    source
                  )
                )
              : source[start] === '['
                ? normalizeAuraLiteral(source, true).pipe(
                    Result.mapError(message => new SchemaIssue.InvalidValue({ message }, source)),
                    Result.flatMap(value =>
                      Schema.Unknown.pipe(
                        Schema.Array,
                        Schema.fromJsonString,
                        Schema.decodeUnknownResult
                      )(value).pipe(Result.mapError(error => error.issue))
                    )
                  )
                : Result.succeed(source.split(',').map(value => value.trim()))
          ),
          Effect.fromResult
        )
      ),
      encode: SchemaGetter.transform(source => JSON.stringify(source))
    }),
    Schema.decodeTo(
      Schema.Array(
        Schema.Unknown.pipe(
          Schema.check(
            Schema.makeFilter(
              value =>
                Option.isSome(
                  Schema.decodeUnknownOption(scalar)(isString(value) || isBoolean(value) ? String(value) : value)
                ),
              {
                message: 'Expected an array item accepted by the declared basic scalar type.'
              }
            )
          )
        )
      )
    )
  );

const object = Schema.Record(Schema.String, Schema.Unknown);
const treeItemFields = Schema.Struct({
  label: Schema.String,
  name: Schema.optional(Schema.String),
  expanded: Schema.optional(Schema.Boolean),
  disabled: Schema.optional(Schema.Boolean),
  href: Schema.optional(Schema.String)
});
type TreeItem = Schema.Schema.Type<typeof treeItemFields> & { readonly items?: readonly TreeItem[] };
const treeItem: Schema.Codec<TreeItem> = Schema.Struct({
  ...treeItemFields.fields,
  items: Schema.suspend(() => treeItem).pipe(Schema.Array, Schema.optional)
});
export const treeItemsLiteral = treeItem.pipe(Schema.Array, auraLiteralSchema);

/** Properties explicitly documented as JSON, not every Object or List in the catalog. */
export const structuredAttributeSchemas = [
  ...['forceCommunity:waveDashboard', 'wave:waveDashboard'].map(tag => ({
    tag,
    attribute: 'filter',
    schema: auraLiteralSchema(object)
  })),
  { tag: 'wave:update', attribute: 'value', schema: auraLiteralSchema(object) },
  {
    tag: 'lightning:omniChannelStatusChanged',
    attribute: 'channels',
    schema: object.pipe(Schema.Array, auraLiteralSchema)
  },
  // The API explicitly defaults parameters to null; preserve its JSON wire representation as well as objects.
  { tag: 'force:canvasApp', attribute: 'parameters', schema: object.pipe(Schema.NullOr, auraLiteralSchema) },
  ...[
    ['aura:html', 'HTMLAttributes'],
    ['force:createRecord', 'defaultFieldValues'],
    ['force:navigateToComponent', 'componentAttributes'],
    ['forceCommunity:routeLink', 'routeInput'],
    ['lightning:datatable', 'errors']
  ].map(([tag, attribute]) => ({ tag, attribute, schema: auraLiteralSchema(object) })),
  ...['lightning:isUrlAddressable', 'lightning:hasPageReference'].map(tag => ({
    tag,
    attribute: 'pageReference',
    schema: auraLiteralSchema(
      Schema.Struct({
        type: Schema.String,
        attributes: object,
        state: Schema.optional(object)
      })
    )
  })),
  ...[
    ['lightning:datatable', 'data'],
    ['lightning:treeGrid', 'data'],
    ['lightning:datatable', 'draftValues']
  ].map(([tag, attribute]) => ({
    tag,
    attribute,
    schema: object.pipe(Schema.Array, auraLiteralSchema)
  })),
  { tag: 'lightning:tree', attribute: 'items', schema: treeItemsLiteral },
  {
    tag: 'lightning:pillContainer',
    attribute: 'items',
    schema: Schema.Struct({
      label: Schema.String,
      name: Schema.optional(Schema.String),
      type: Schema.optional(Schema.Literals(['icon', 'avatar'])),
      iconName: Schema.optional(Schema.String),
      src: Schema.optional(Schema.String),
      href: Schema.optional(Schema.String),
      hasError: Schema.optional(Schema.Boolean),
      variant: Schema.optional(Schema.String),
      fallbackIconName: Schema.optional(Schema.String)
    }).pipe(
      Schema.check(
        Schema.makeFilter(
          pill =>
            pill.type !== 'icon' ||
            (isNotUndefined(pill.iconName) &&
              Option.isSome(Schema.decodeUnknownOption(openIconDescriptor)(pill.iconName))),
          {
            message:
              'Icon pills require an iconName in category:name format. The official Aura example includes standard:account despite utility-only prose.'
          }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          pill =>
            pill.type !== 'avatar' ||
            (isNotUndefined(pill.src) &&
              (isUndefined(pill.variant) || Option.isSome(Schema.decodeUnknownOption(avatarVariant)(pill.variant))) &&
              (isUndefined(pill.fallbackIconName) ||
                Option.isSome(Schema.decodeUnknownOption(avatarFallbackIconDescriptor)(pill.fallbackIconName)))),
          {
            message:
              'Avatar pills require src, a supported avatar variant, and a standard/custom fallback icon when supplied.'
          }
        )
      ),
      Schema.Array,
      auraLiteralSchema
    )
  }
];
