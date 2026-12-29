/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { ApexClassId } from '@salesforce/effect-schemas/ids';
import * as Array from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { type AsyncTestArrayConfiguration, type AsyncTestConfiguration, type TestItem } from '../tests/apiTypes.js';
import { queryNamespaces } from './namespaces.js';
import { ApexOperationError } from './schema/errors.js';
import {
  type BuildAsyncPayloadOptions,
  type BuildSyncPayloadOptions,
  BuildAsyncPayloadOptionsSchema,
  BuildSyncPayloadOptionsSchema,
  SyncTestConfigurationSchema
} from './schema/testPayloads.js';
import { parseDottedName, parseTestSelection, resolveTestSelection, testItemFromSelection } from './testSelection.js';

const classItem = (className: string): TestItem =>
  Match.value(parseDottedName(className.trim())).pipe(
    Match.tagsExhaustive({
      UnqualifiedName: ({ name }) => (Schema.is(ApexClassId)(name) ? { classId: name } : { className: name }),
      QualifiedName: ({ namespace, name }) => ({ className: `${namespace}.${name}` })
    })
  );

const classPayload = (classNames: string, skipCodeCoverage: boolean, flow: boolean): AsyncTestArrayConfiguration => ({
  tests: Array.map(classNames.split(','), name => (flow ? { className: name.trim() } : classItem(name))),
  testLevel: 'RunSpecifiedTests',
  skipCodeCoverage
});

const buildTestPayload = Effect.fn('Apex.buildTestPayload')(function* (
  connection: Connection,
  testNames: string,
  skipCodeCoverage: boolean
) {
  // Two-part Apex names and three-part Flow names need org data to distinguish a namespace from a class.
  return yield* Effect.cached(queryNamespaces(connection)).pipe(
    Effect.flatMap(namespaceInfos => {
      const resolveSelection = resolveTestSelection(namespaceInfos);
      return Effect.forEach(
        testNames.split(','),
        Effect.fn('Apex.parseTestSelection')(function* (test) {
          return yield* resolveSelection(parseTestSelection(test.trim())).pipe(Effect.map(testItemFromSelection));
        })
      );
    }),
    Effect.map(
      items =>
        ({
          tests: Array.map(
            Object.values(
              Array.groupBy(
                Array.map(items, (item, index) => ({ item, index })),
                ({ item, index }) => (isNotUndefined(item.testMethods) ? `class:${item.className}` : `item:${index}`)
              )
            ),
            group =>
              group.length === 1
                ? group[0].item
                : {
                    ...group[0].item,
                    testMethods: Array.flatMap(group, ({ item }) => item.testMethods ?? [])
                  }
          ),
          testLevel: 'RunSpecifiedTests',
          skipCodeCoverage
        }) satisfies AsyncTestArrayConfiguration
    )
  );
});

/** Builds a synchronous runner payload without executing tests. */
export const buildSyncPayload = Effect.fn('Apex.buildSyncPayload')(
  function* (connection: Connection, options: BuildSyncPayloadOptions) {
    const {
      testLevel,
      tests,
      classNames,
      category,
      maxFailedTests,
      skipCodeCoverage = false
    } = yield* Schema.decodeUnknownEffect(BuildSyncPayloadOptionsSchema)(options);
    const payload = tests
      ? yield* buildTestPayload(connection, tests, skipCodeCoverage)
      : classNames && category
        ? classPayload(classNames, skipCodeCoverage, true)
        : classNames
          ? {
              tests: Array.map(classNames.split(','), classItem),
              testLevel,
              skipCodeCoverage
            }
          : { testLevel, ...(category && { category: category.split(',') }), skipCodeCoverage };
    return yield* Schema.decodeUnknownEffect(SyncTestConfigurationSchema)({
      ...payload,
      ...(isNotUndefined(maxFailedTests) && { maxFailedTests })
    });
  },
  Effect.catchTag('SchemaError', cause =>
    Effect.fail(new ApexOperationError({ operation: 'buildSyncPayload', message: cause.message }))
  )
);

/** Builds an asynchronous runner payload without executing tests. */
export const buildAsyncPayload = Effect.fn('Apex.buildAsyncPayload')(function* (
  connection: Connection,
  options: BuildAsyncPayloadOptions
) {
  const {
    testLevel,
    tests,
    classNames,
    suiteNames,
    category,
    maxFailedTests,
    skipCodeCoverage = false
  } = yield* Schema.decodeUnknownEffect(BuildAsyncPayloadOptionsSchema)(options);
  const payload: AsyncTestConfiguration | AsyncTestArrayConfiguration = tests
    ? yield* buildTestPayload(connection, tests, skipCodeCoverage)
    : classNames
      ? classPayload(classNames, skipCodeCoverage, Boolean(category))
      : { suiteNames, testLevel, ...(category && { category: category.split(',') }), skipCodeCoverage };
  return { ...payload, ...(isNotUndefined(maxFailedTests) && { maxFailedTests }) };
});
