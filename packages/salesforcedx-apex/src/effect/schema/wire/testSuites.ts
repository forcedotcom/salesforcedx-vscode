/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexTestSuiteId as WireApexTestSuiteId } from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { TestSuiteSchema } from '../testSuites.js';
import { ApexClassId, ApexTestSuiteId } from './ids.js';

export const TestSuiteIdQueryResponseSchema = Schema.Struct({ Id: ApexTestSuiteId });
export const ApexClassIdQueryResponseSchema = Schema.Struct({ Id: ApexClassId });
export const TestSuiteMembershipRecordSchema = Schema.Struct({ ApexClassId });

const suiteId = WireApexTestSuiteId.pipe(Schema.decodeTo(Schema.String));
const suiteFields = { TestSuiteName: TestSuiteSchema.fields.TestSuiteName };
export const TestSuiteRecordSchema = Schema.Union([
  Schema.Struct({ id: suiteId, ...suiteFields }),
  Schema.Struct({ Id: suiteId, ...suiteFields })
]).pipe(
  Schema.decodeTo(TestSuiteSchema, {
    decode: SchemaGetter.transform(record => ({
      id: 'id' in record ? record.id : record.Id,
      TestSuiteName: record.TestSuiteName
    })),
    encode: SchemaGetter.transform(suite => ({ Id: suite.id, TestSuiteName: suite.TestSuiteName }))
  })
);
