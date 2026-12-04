/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';

const calendarDate = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      value => {
        const parts = /^([+-]?\d{4,6})-(\d{1,2})-(\d{1,2})/.exec(value);
        if (isNull(parts)) return false;
        const [year, month, day] = parts.slice(1).map(Number);
        const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
        const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
      },
      { message: 'Expected an existing calendar date (including leap-year rules).' }
    )
  )
);

// Canonical ISO forms used by Aura's generic Date converter; no locale or browser Date.parse guessing.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-util/src/main/java/org/auraframework/util/date/DateServiceImpl.java
export const auraDateLiteral = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(
      /^\d{4}-\d{1,2}-\d{1,2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{3})?)?(?:Z|[+-](?:(?:0\d|1[0-7]):[0-5]\d|18:00)))?$/,
      {
        message: 'Expected an ISO date (YYYY-MM-DD) or date-time with a timezone (YYYY-MM-DDTHH:mm:ss.SSSZ).'
      }
    )
  ),
  Schema.decodeTo(calendarDate),
  Schema.annotate({
    description:
      'An ISO calendar date or date-time in the Aura Date converter format, with calendar and leap-year validation.'
  })
);

// String/Object formatting inputs are broader than the Java Date converter: local time and extended ISO forms are valid.
// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-formatted-date-time.html
export const isoDateTimeLiteral = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(
      /^(?:\d{4}|[+-]\d{6})-\d{1,2}-\d{1,2}(?:[Tt](?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?|24:00(?::00(?:\.0{1,9})?)?)(?:[Zz]|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/,
      {
        message: 'Expected an ISO calendar date or date-time, optionally with a timezone offset.'
      }
    )
  ),
  Schema.decodeTo(calendarDate),
  Schema.annotate({
    description:
      'An ISO calendar date/date-time string. Formatting inputs can contain local time or a timezone offset; calendar and leap-year rules still apply.'
  })
);
