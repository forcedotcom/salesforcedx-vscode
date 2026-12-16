/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isNullish, isString, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { auraLiteralSchema } from './auraLiteralSchemas';
import { integerLiteral } from './numericAttributeSchemas';

// Aura references, not the similarly named LWC custom-datatype APIs.
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-datatable.html
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-tree-grid.html
const columnType = Schema.Literals([
  'action',
  'boolean',
  'button',
  'button-icon',
  'currency',
  'date',
  'date-local',
  'email',
  'location',
  'number',
  'percent',
  'phone',
  'text',
  'url'
]);
const firstTreeColumnType = columnType.pick([
  'button',
  'button-icon',
  'currency',
  'date',
  'number',
  'percent',
  'text',
  'url'
]);
const fieldReference = Schema.Struct({ fieldName: Schema.String });
const tableAction = Schema.Struct({
  label: Schema.String,
  name: Schema.String,
  disabled: Schema.optional(Schema.Boolean),
  checked: Schema.optional(Schema.Boolean),
  iconName: Schema.optional(Schema.String)
});
const tableActions = Schema.Array(tableAction);
const rowValue = <A, I>(schema: Schema.Codec<A, I>) => Schema.Union([schema, fieldReference]);
const integer = Schema.Union([Schema.Number, Schema.NumberFromString]).pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isFinite())
);
const record = Schema.Record(Schema.String, Schema.Unknown);
const typeComponents = new Map([
  ['action', 'lightning:buttonMenu'],
  ['button', 'lightning:button'],
  ['button-icon', 'lightning:buttonIcon'],
  ['currency', 'lightning:formattedNumber'],
  ['number', 'lightning:formattedNumber'],
  ['percent', 'lightning:formattedNumber'],
  ['date', 'lightning:formattedDateTime'],
  ['date-local', 'lightning:formattedDateTime'],
  ['location', 'lightning:formattedLocation'],
  ['text', 'lightning:formattedText'],
  ['url', 'lightning:formattedUrl']
]);
const numberAttributes = [
  'minimumIntegerDigits',
  'minimumFractionDigits',
  'maximumFractionDigits',
  'minimumSignificantDigits',
  'maximumSignificantDigits'
];
// The table exposes only a subset of each base component's attributes. Unknown fields stay open.
const typeAttributeNames = new Map<string, readonly string[]>([
  ['action', ['rowActions', 'menuAlignment', 'alternativeText']],
  ['button', ['disabled', 'iconName', 'iconPosition', 'label', 'name', 'title', 'variant']],
  ['button-icon', ['alternativeText', 'class', 'disabled', 'iconClass', 'iconName', 'name', 'title', 'variant']],
  ['currency', ['currencyCode', 'currencyDisplayAs', ...numberAttributes, 'step']],
  ['number', numberAttributes],
  ['percent', [...numberAttributes, 'step']],
  [
    'date',
    ['day', 'era', 'hour', 'hour12', 'minute', 'month', 'second', 'timeZone', 'timeZoneName', 'weekday', 'year']
  ],
  ['date-local', ['day', 'month', 'year']],
  ['location', ['latitude', 'longitude']],
  ['text', ['linkify']],
  ['url', ['label', 'target', 'tooltip']]
]);

/** Every delegated reference is checked against the catalog by constraint tests; table-only fields use inline schemas. */
export const tableAttributeReferences = [...typeComponents].flatMap(([type, component]) =>
  (typeAttributeNames.get(type) ?? [])
    .filter(attribute => attribute !== 'rowActions')
    .map(attribute => ({
      component: attribute === 'step' ? 'lightning:input' : component,
      attribute,
      literals: attribute === 'step' ? new Map([['type', 'number']]) : undefined
    }))
);

/** Reuse the same scalar schemas for literal typeAttributes; fieldName references remain runtime-dependent. */
export const tableColumnsSchema =
  (
    attributeError: (
      tag: string,
      attribute: string,
      value: string,
      literals?: ReadonlyMap<string, string | undefined>
    ) => Option.Option<string>
  ) =>
  (tag: string, literals?: ReadonlyMap<string, string | undefined>) => {
    // Only absent bounds use documented defaults. Explicit dynamic/invalid bounds remain unknown.
    const bound = (name: string, fallback: number) =>
      literals?.has(name) === true
        ? Schema.decodeUnknownOption(integerLiteral)(literals.get(name)).pipe(
            Option.filter(value => value > 0),
            Option.getOrUndefined
          )
        : fallback;
    const minimumWidth = bound('minColumnWidth', 50);
    const maximumWidth = bound('maxColumnWidth', 1000);
    const column = Schema.Struct({
      // Action/button columns in official examples omit these; never enforce obsolete catalog dataKey as required.
      label: Schema.optional(Schema.String),
      fieldName: Schema.optional(Schema.String),
      dataKey: Schema.optional(Schema.String),
      columnKey: Schema.optional(Schema.String),
      type: Schema.optional(columnType),
      initialWidth: Schema.optional(integer),
      fixedWidth: Schema.optional(integer),
      editable: Schema.Boolean.pipe(rowValue, Schema.optional),
      sortable: Schema.optional(Schema.Boolean),
      hideDefaultActions: Schema.optional(Schema.Boolean),
      hideLabel: Schema.optional(Schema.Boolean),
      wrapText: Schema.optional(Schema.Boolean),
      typeAttributes: Schema.optional(record),
      actions: tableActions.pipe(Schema.NullOr, Schema.optional),
      cellAttributes: Schema.optional(
        Schema.Struct({
          alignment: Schema.Literals(['left', 'center', 'right']).pipe(rowValue, Schema.optional),
          class: Schema.String.pipe(rowValue, Schema.optional),
          iconName: Schema.String.pipe(rowValue, Schema.optional),
          iconPosition: Schema.Literals(['left', 'right']).pipe(rowValue, Schema.optional)
        })
      )
    }).pipe(
      Schema.check(
        Schema.makeFilter(value => {
          const component = typeComponents.get(value.type ?? 'text');
          if (isUndefined(component) || isUndefined(value.typeAttributes)) return true;
          const rowActions = value.typeAttributes.rowActions;
          if (
            value.type === 'action' &&
            !isNullish(rowActions) &&
            !Schema.is(fieldReference)(rowActions) &&
            !Schema.is(tableActions)(rowActions)
          )
            return 'typeAttributes.rowActions must be an array of label/name action objects (or an unresolved row-field reference).';
          const supported = new Set(typeAttributeNames.get(value.type ?? 'text'));
          const typeAttributeLiterals = new Map(
            Object.entries(value.typeAttributes).map(
              ([attribute, literal]) =>
                [
                  attribute,
                  isNullish(literal) || Schema.is(fieldReference)(literal)
                    ? undefined
                    : isString(literal)
                      ? literal
                      : JSON.stringify(literal)
                ] as const
            )
          );
          const errors = Object.entries(value.typeAttributes).flatMap(([attribute, literal]) =>
            attribute === 'rowActions' ||
            !supported.has(attribute) ||
            isNullish(literal) ||
            Schema.is(fieldReference)(literal)
              ? []
              : attributeError(
                  attribute === 'step' && ['currency', 'percent'].includes(value.type ?? 'text')
                    ? 'lightning:input'
                    : component,
                  attribute,
                  isString(literal) ? literal : JSON.stringify(literal),
                  attribute === 'step' ? new Map([...typeAttributeLiterals, ['type', 'number']]) : typeAttributeLiterals
                ).pipe(
                  Option.map(message => `typeAttributes.${attribute}: ${message}`),
                  Option.toArray
                )
          );
          return errors.length > 0 ? errors.join('; ') : true;
        })
      ),
      Schema.check(
        Schema.makeFilter(
          value =>
            isUndefined(value.initialWidth) ||
            !isUndefined(value.fixedWidth) ||
            isUndefined(minimumWidth) ||
            value.initialWidth >= minimumWidth,
          {
            message: `Expected initialWidth at least ${minimumWidth}, from literal minColumnWidth or its documented default.`
          }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          value =>
            isUndefined(value.initialWidth) ||
            !isUndefined(value.fixedWidth) ||
            isUndefined(maximumWidth) ||
            value.initialWidth <= maximumWidth,
          {
            message: `Expected initialWidth at most ${maximumWidth}, from literal maxColumnWidth or its documented default.`
          }
        )
      )
    );
    return column.pipe(
      Schema.Array,
      Schema.check(
        Schema.makeFilter(
          columns =>
            tag !== 'lightning:treeGrid' ||
            columns.length === 0 ||
            isUndefined(columns[0].type) ||
            Schema.is(firstTreeColumnType)(columns[0].type),
          {
            message: `The first tree-grid column supports ${firstTreeColumnType.literals.join(', ')}.`
          }
        )
      ),
      auraLiteralSchema
    );
  };
