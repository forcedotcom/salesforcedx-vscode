/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import { ApexClassId, DebugLevelId, SalesforceId, AsyncApexJobId, TraceFlagId } from '@salesforce/effect-schemas/ids';
import { TraceFlagEntityId } from '../../src/effect/schema/salesforceId';

describe('Salesforce ID schemas', () => {
  it('accepts 15- and 18-character alphanumeric Salesforce IDs', () => {
    expect(Schema.is(SalesforceId)('001xx0000000001')).toBe(true);
    expect(Schema.is(SalesforceId)('001xx0000000001AAA')).toBe(true);
    expect(Schema.is(SalesforceId)('001xx000000000')).toBe(false);
    expect(Schema.is(SalesforceId)('001xx000000000!')).toBe(false);
  });

  it('accepts only IDs with the ApexClass prefix', () => {
    expect(Schema.is(ApexClassId)('01p2M00000O6tXZQAZ')).toBe(true);
    expect(Schema.is(ApexClassId)('707xx0000AGQ3jbQQD')).toBe(false);
  });

  it('accepts only IDs with the test run prefix', () => {
    expect(Schema.is(AsyncApexJobId)('707xx0000AGQ3jbQQD')).toBe(true);
    expect(Schema.is(AsyncApexJobId)('01p2M00000O6tXZQAZ')).toBe(false);
  });

  it.each(['005000000000001', '01p000000000001', '01q000000000001'])(
    'accepts User, ApexClass and ApexTrigger trace entities: %s',
    id => {
      expect(Schema.is(TraceFlagEntityId)(id)).toBe(true);
      expect(Schema.is(TraceFlagEntityId)(`${id}AAA`)).toBe(true);
    }
  );

  it.each(['001000000000001', '005short', '01p00000000000!', '01q000000000001AAAA'])(
    'rejects invalid trace entities: %s',
    id => expect(Schema.is(TraceFlagEntityId)(id)).toBe(false)
  );

  it('rejects lowercase 18-character suffixes', () => {
    expect(Schema.is(SalesforceId)('001xx0000000001aaa')).toBe(false);
    expect(Schema.is(ApexClassId)('01p2M00000O6tXZqaz')).toBe(false);
    expect(Schema.is(AsyncApexJobId)('707xx0000AGQ3jbqqd')).toBe(false);
    expect(Schema.is(DebugLevelId)('7dl000000000001aaa')).toBe(false);
    expect(Schema.is(TraceFlagEntityId)('005000000000001aaa')).toBe(false);
  });

  it('requires correctly sized DebugLevel and TraceFlag IDs with their own prefixes', () => {
    expect(Schema.is(DebugLevelId)('7dl000000000001')).toBe(true);
    expect(Schema.is(TraceFlagId)('7tf000000000001AAA')).toBe(true);
    expect(Schema.is(DebugLevelId)('7tf000000000001')).toBe(false);
    expect(Schema.is(TraceFlagId)('7dl000000000001')).toBe(false);
    expect(Schema.is(DebugLevelId)('7dl1')).toBe(false);
    expect(Schema.is(TraceFlagId)('7tf00000000000!')).toBe(false);
  });
});
