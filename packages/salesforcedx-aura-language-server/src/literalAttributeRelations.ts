/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as DateTime from 'effect/DateTime';
import * as Option from 'effect/Option';
import { isBoolean, isString, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as AST from 'effect/SchemaAST';
import { auraLiteralSchema } from './auraLiteralSchemas';
import { isoDateTimeLiteral } from './dateAttributeSchemas';
import { auraTimeLiteral } from './formattedAttributeSchemas';
import { integerLiteral } from './numericAttributeSchemas';

const nonnegativeInteger = integerLiteral.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const integerPairs = new Map([
  ['lightning:input.maxlength', 'minlength'],
  ['lightning:textarea.maxlength', 'minlength'],
  ['lightning:duallistbox.max', 'min'],
  ['lightning:datatable.maxColumnWidth', 'minColumnWidth'],
  ['lightning:treegrid.maxColumnWidth', 'minColumnWidth']
]);
const clock = (value: string) => {
  const [hour, minute, seconds = '0'] = value.split(/[Zz+-]/)[0].split(':');
  return Number(hour) * 3600 + Number(minute) * 60 + Number(seconds);
};
const requiredByLiteral = new Map([
  ['lightning:buttonmenu.isDraft.true', ['draftAlternativeText']],
  ['lightning:menuitem.isDraft.true', ['draftAlternativeText']],
  ['forcecommunity:analyticsinteraction.hitType.event', ['eventAction', 'eventCategory']],
  ['forcecommunity:analyticsinteraction.hitType.social', ['socialAction', 'socialNetwork', 'socialTarget']],
  ['forcecommunity:analyticsinteraction.hitType.timing', ['timingCategory', 'timingVar', 'timingValue']],
  ['forcecommunity:analyticsinteractiongtag.event.timing_complete', ['name', 'value']]
]);
const dateOrder = (value: string) => {
  const [year, month, day] = value.split(/[Tt]/)[0].split('-').map(Number);
  return year * 372 + month * 31 + day;
};
const hasOffset = (value: string) => /(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(value);
const comparableDateTime = (value: string) => {
  const normalized = value.replace(
    /^(\d{4})-(\d{1,2})-(\d{1,2})/,
    (_match, year: string, month: string, day: string) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  );
  // Compare two local wall-clock values in the same synthetic zone; never guess an org zone for mixed operands.
  return DateTime.make(
    hasOffset(normalized) ? normalized : /[Tt]/.test(normalized) ? `${normalized}Z` : `${normalized}T00:00:00Z`
  ).pipe(Option.map(DateTime.toEpochMillis));
};

/** Only refine relationships with valid literal operands. Negative length sentinels and dynamic values stay unknown. */
export const refineLiteralRelations =
  (
    tag: string,
    attribute: string,
    literals: ReadonlyMap<string, string | undefined> | undefined,
    variant?: string,
    contextComplete = true
  ) =>
  (schema: Schema.Decoder<unknown>) => {
    if (isUndefined(literals)) return schema;
    const minimumName = integerPairs.get(`${tag.toLowerCase()}.${attribute}`);
    const minimum = Schema.decodeUnknownOption(nonnegativeInteger)(
      isUndefined(minimumName) ? undefined : literals.get(minimumName)
    );
    const maximum = Schema.decodeUnknownOption(nonnegativeInteger)(literals.get(attribute));
    const normalized = tag.toLowerCase();
    const type = literals.get('type');
    const min = literals.get('min');
    const max = literals.get('max');
    const datesKnown =
      normalized === 'lightning:input' &&
      attribute === 'max' &&
      type === 'date' &&
      isString(min) &&
      isString(max) &&
      /^\d{4}-\d{1,2}-\d{1,2}$/.test(min) &&
      /^\d{4}-\d{1,2}-\d{1,2}$/.test(max) &&
      Option.isSome(Schema.decodeUnknownOption(isoDateTimeLiteral)(min)) &&
      Option.isSome(Schema.decodeUnknownOption(isoDateTimeLiteral)(max));
    const timeRange =
      normalized === 'lightning:input' &&
      type === 'time' &&
      attribute === 'value' &&
      isString(min) &&
      isString(max) &&
      Option.isSome(Schema.decodeUnknownOption(auraTimeLiteral)(min)) &&
      Option.isSome(Schema.decodeUnknownOption(auraTimeLiteral)(max));
    const datetimesKnown =
      normalized === 'lightning:input' &&
      type === 'datetime' &&
      attribute === 'max' &&
      isString(min) &&
      isString(max) &&
      hasOffset(min) === hasOffset(max) &&
      Option.isSome(Schema.decodeUnknownOption(isoDateTimeLiteral)(min)) &&
      Option.isSome(Schema.decodeUnknownOption(isoDateTimeLiteral)(max));
    const minInstant = datetimesKnown ? comparableDateTime(min) : Option.none<number>();
    const maxInstant = datetimesKnown ? comparableDateTime(max) : Option.none<number>();
    return schema.pipe(
      Schema.check(
        Schema.makeFilter(
          (value: unknown) => {
            if (
              !contextComplete ||
              normalized !== 'force:showtoast' ||
              attribute !== 'messageTemplate' ||
              !isString(value)
            )
              return true;
            const indices = [...value.matchAll(/\{(\d+)\}/g)].map(match => Number(match[1]));
            if (indices.length === 0) return true;
            if (!literals.has('messageTemplateData')) return false;
            const data = Schema.Unknown.pipe(
              Schema.Array,
              auraLiteralSchema,
              Schema.decodeUnknownOption
            )(literals.get('messageTemplateData'));
            return Option.isNone(data) || indices.every(index => index < data.value.length);
          },
          { message: 'Template placeholders require messageTemplateData with an entry for every literal index.' }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          (value: unknown) =>
            !contextComplete ||
            (!isString(value) && !isBoolean(value)) ||
            (requiredByLiteral.get(`${normalized}.${attribute}.${String(value)}`) ?? []).every(name =>
              literals.has(name)
            ),
          {
            message:
              'The literal controlling value requires its documented companion attributes on this owner (including own aura:set children).'
          }
        )
      ),
      Schema.check(
        Schema.makeFilter(() => Option.isNone(minimum) || Option.isNone(maximum) || minimum.value <= maximum.value, {
          message: `Expected ${attribute} greater than or equal to literal ${minimumName}.`
        })
      ),
      Schema.check(
        Schema.makeFilter(() => !datesKnown || dateOrder(min) <= dateOrder(max), {
          message: 'Expected max date on or after min date.'
        })
      ),
      Schema.check(
        Schema.makeFilter(
          () => Option.isNone(minInstant) || Option.isNone(maxInstant) || minInstant.value <= maxInstant.value,
          {
            message:
              'Expected max datetime on or after min datetime; literal operands must share a timezone interpretation.'
          }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          (value: unknown) => {
            if (!timeRange || !isString(value)) return true;
            const low = clock(min);
            const high = clock(max);
            const current = clock(value);
            // HTML time is periodic: min=23:00,max=02:00 is a valid overnight range, not an inverted-bound error.
            return low <= high ? current >= low && current <= high : current >= low || current <= high;
          },
          { message: 'Expected a time inside the literal min/max interval (including overnight intervals).' }
        )
      ),
      Schema.check(
        Schema.makeFilter(
          (value: unknown) =>
            normalized !== 'lightning:buttonicon' ||
            attribute !== 'size' ||
            isUndefined(variant) ||
            (variant === 'bare'
              ? value !== 'xx-small'
              : ['border', 'border-filled', 'border-inverse', 'brand', 'container'].includes(variant)
                ? value !== 'large'
                : true),
          {
            message:
              'Bare button icons support x-small through large; known non-bare variants support xx-small through medium.'
          }
        )
      ),
      Schema.annotate({
        description: AST.resolveDescription(schema.ast)
      })
    );
  };
