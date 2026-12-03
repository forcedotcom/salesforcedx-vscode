/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import { OrgId, SalesforceId } from '../../../../src/core/schemas/salesforceId';

describe('SalesforceId', () => {
  it('constructs a services-branded Salesforce ID without changing its value', () => {
    expect(SalesforceId.make('001000000000000AAA')).toBe('001000000000000AAA');
  });
});

describe('OrgId', () => {
  it.each(['00D000000000001', '00Dxx0000001gPLEAY'])('accepts %p', value => {
    expect(Schema.is(OrgId)(value)).toBe(true);
  });

  it.each(['001000000000000', '001000000000000AAA', '00d000000000001', '00Dxx'])('rejects %p', value => {
    expect(Schema.is(OrgId)(value)).toBe(false);
  });
});
