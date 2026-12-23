/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexClassId } from '@salesforce/effect-schemas/ids';
import * as HashSet from 'effect/HashSet';
import * as Option from 'effect/Option';
import { isNotNull, isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { messages } from '../../i18n/i18n.js';
import { TestLevelSchema } from '../testTypes.js';

const syncTestLevelSchema = Schema.Literal('RunSpecifiedTests').annotate({
  message: 'Synchronous tests require RunSpecifiedTests'
});

/** A selected test class, optionally restricted to named methods. */
export const TestItemSchema = Schema.Struct({
  /** Apex class name, including its namespace when needed (namespace.ClassName). */
  className: Schema.optional(Schema.NonEmptyString.check(Schema.isTrimmed())),
  /** ApexClass record ID. */
  classId: Schema.optional(ApexClassId),
  /** Omit to run every test method in the class. */
  testMethods: Schema.NonEmptyString.check(Schema.isTrimmed()).pipe(Schema.Array, Schema.mutable, Schema.optional),
  /** Namespace associated with the class or method. */
  namespace: Schema.optional(Schema.String),
  category: Schema.optional(Schema.String)
}).check(
  Schema.makeFilter(
    ({ className, classId }) =>
      isNotUndefined(className) !== isNotUndefined(classId)
        ? undefined
        : 'Specify either a test class name or an Apex class ID, not both',
    {
      identifier: 'TestItem',
      description: 'Exactly one of className or classId is required.'
    }
  )
);

/** Synchronous selections identify exactly one class, allowing repeated selections and multiple methods. */
const SyncTestItemsSchema = Schema.Array(TestItemSchema)
  .pipe(Schema.mutable)
  .check(
    Schema.isMinLength(1, { message: messages.syncClassErr }),
    Schema.makeFilter(
      tests =>
        HashSet.size(
          HashSet.fromIterable(
            tests.map(({ className, classId }) => (isNotUndefined(className) ? `name:${className}` : `id:${classId}`))
          )
        ) === 1
          ? undefined
          : messages.syncClassErr,
      {
        identifier: 'SyncTestItems',
        description: 'Every selection must refer to the same class name or ID; repeated selections are allowed.'
      }
    )
  );

/** Tooling synchronous request; test selection and request limits are validated before sending. */
export const SyncTestConfigurationSchema = Schema.Struct({
  classNames: Schema.optional(
    Schema.NonEmptyString.check(Schema.isTrimmed()).check(
      Schema.isPattern(/^[^,]+$/u, { message: messages.syncClassErr })
    )
  ),
  /** Only one distinct class is allowed for synchronous runs. */
  tests: Schema.optional(SyncTestItemsSchema),
  /** The only supported synchronous test level is RunSpecifiedTests. */
  testLevel: Schema.optional(syncTestLevelSchema),
  /** Maximum tolerated Apex test failures; 0 stops after the first failure. */
  maxFailedTests: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0, { message: 'maxFailedTests must be an integer from 0 to 1,000,000' }),
      Schema.isLessThanOrEqualTo(1_000_000, { message: 'maxFailedTests must be an integer from 0 to 1,000,000' })
    )
  ),
  /** Skip code coverage collection for a faster run. */
  skipCodeCoverage: Schema.optional(Schema.Boolean),
  /** Apex or Flow test categories. */
  category: Schema.Array(Schema.NonEmptyString.check(Schema.isTrimmed()))
    .check(Schema.isMinLength(1, { message: messages.syncClassErr }))
    .pipe(Schema.mutable, Schema.optional)
}).check(
  Schema.makeFilter(
    ({ tests, classNames, category }) =>
      isNotUndefined(tests) && isNotUndefined(classNames)
        ? { path: ['classNames'], issue: 'Specify tests or classNames, not both' }
        : isNotUndefined(tests) || isNotUndefined(classNames) || isNotUndefined(category)
          ? undefined
          : messages.payloadErr,
    {
      identifier: 'SyncTestConfiguration',
      description: 'Requires tests, classNames, or category. The tests and classNames selectors cannot be combined.'
    }
  )
);

const testPayloadOptionsFields = {
  tests: Schema.optional(Schema.String),
  classNames: Schema.optional(Schema.String),
  category: Schema.optional(Schema.String),
  skipCodeCoverage: Schema.optional(Schema.Boolean),
  /** Maximum tolerated Apex test failures; 0 stops after the first failure. */
  maxFailedTests: SyncTestConfigurationSchema.fields.maxFailedTests
};

export const BuildSyncPayloadOptionsSchema = Schema.Struct({
  testLevel: syncTestLevelSchema,
  ...testPayloadOptionsFields
}).check(
  Schema.makeFilter(
    ({ tests, classNames, category }) => (tests || classNames || category ? undefined : messages.payloadErr),
    {
      identifier: 'BuildSyncPayloadOptions',
      description: 'Requires a non-empty tests, classNames, or category selection.'
    }
  )
);
export type BuildSyncPayloadOptions = typeof BuildSyncPayloadOptionsSchema.Type;

// Published async inputs allow null for selectors and coverage; treat it like an omitted option.
const optionalAsyncField = <S extends Schema.Top>(schema: S) =>
  schema.pipe(
    Schema.NullOr,
    Schema.optional,
    Schema.decodeTo(schema.pipe(Schema.toType, Schema.optional), {
      decode: SchemaGetter.transformOptional(Option.filter(isNotNull)),
      encode: SchemaGetter.passthrough()
    })
  );

export const BuildAsyncPayloadOptionsSchema = Schema.Struct({
  testLevel: TestLevelSchema,
  tests: optionalAsyncField(Schema.String),
  classNames: optionalAsyncField(Schema.String),
  category: optionalAsyncField(Schema.String),
  skipCodeCoverage: optionalAsyncField(Schema.Boolean),
  maxFailedTests: testPayloadOptionsFields.maxFailedTests,
  suiteNames: optionalAsyncField(Schema.String)
}).annotate({ identifier: 'BuildAsyncPayloadOptions' });
export type BuildAsyncPayloadOptions = typeof BuildAsyncPayloadOptionsSchema.Encoded;
