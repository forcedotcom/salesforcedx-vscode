/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import {
  ApexTestSuiteId,
  SalesforceId,
  type ApexTestSuiteId as ApexTestSuiteIdType,
  type ApexClassId
} from '@salesforce/effect-schemas/ids';
import * as Array from 'effect/Array';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as HashSet from 'effect/HashSet';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import { messages } from '../i18n/i18n.js';
import { createRecord, queryRecords } from './records.js';
import { ApexOperationError } from './schema/errors.js';
import { TestSuiteMembershipSchema } from './schema/testSuites.js';
import {
  ApexClassIdQueryResponseSchema,
  TestSuiteIdQueryResponseSchema,
  TestSuiteRecordSchema
} from './schema/wire/testSuites.js';
import { parseDottedName } from './testSelection.js';

const quote = (value: string): string => value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");

/** Retrieves the suites in the caller's org. */
export const retrieveAllSuites = Effect.fn('Apex.retrieveAllSuites')(function* (connection: Connection) {
  return yield* queryRecords({
    connection,
    operation: 'retrieveAllSuites',
    soql: 'SELECT id, TestSuiteName FROM ApexTestSuite',
    record: TestSuiteRecordSchema,
    tooling: true
  });
});

export const retrieveSuiteId = Effect.fn('Apex.retrieveSuiteId')(function* (connection: Connection, suiteName: string) {
  return yield* queryRecords({
    connection,
    operation: 'retrieveSuiteId',
    soql: `SELECT id FROM ApexTestSuite WHERE TestSuiteName = '${quote(suiteName)}'`,
    record: TestSuiteIdQueryResponseSchema,
    tooling: true
  }).pipe(Effect.map(records => Array.head(records).pipe(Option.map(record => record.Id))));
});

/** Retrieves class membership by suite id. */
export const getTestsInSuite = Effect.fn('Apex.getTestsInSuite')(function* (
  connection: Connection,
  suiteId: ApexTestSuiteIdType
) {
  return yield* queryRecords({
    connection,
    operation: 'getTestsInSuite',
    soql: `SELECT ApexClassId FROM TestSuiteMembership WHERE ApexTestSuiteId = '${quote(suiteId)}'`,
    record: TestSuiteMembershipSchema,
    tooling: true
  });
});

type SuiteWriteError = Effect.Error<ReturnType<typeof createRecord>>;

export class ApexTestSuiteWrites extends Context.Service<
  ApexTestSuiteWrites,
  {
    readonly createSuite: (
      connection: Connection,
      suiteName: string
    ) => Effect.Effect<ApexTestSuiteIdType, SuiteWriteError>;
    readonly createMembership: (
      connection: Connection,
      suiteId: ApexTestSuiteIdType,
      classId: ApexClassId
    ) => Effect.Effect<void, SuiteWriteError>;
  }
>()('@salesforce/apex-node/ApexTestSuiteWrites') {}

const updateSuiteMembership = Effect.fn('Apex.buildSuite.updateMembership')(function* (
  connection: Connection,
  suiteId: ApexTestSuiteIdType,
  suiteName: string,
  classId: ApexClassId,
  className: string,
  alreadyPresent: boolean
) {
  const annotations = { suiteId, suiteName, classId, className };
  if (alreadyPresent) {
    yield* Effect.annotateCurrentSpan({ ...annotations, membership: 'alreadyPresent' });
    return;
  }
  yield* Effect.annotateCurrentSpan({ ...annotations, membership: 'creating' });
  yield* ApexTestSuiteWrites.use(writes => writes.createMembership(connection, suiteId, classId));
  yield* Effect.annotateCurrentSpan({ membership: 'added' });
});

/** Creates or extends a suite using the ApexTestSuiteWrites service. */
export const buildSuiteWith = Effect.fn('Apex.buildSuite')(function* (
  connection: Connection,
  suiteName: string,
  testClasses: readonly string[]
) {
  const suiteId = yield* retrieveSuiteId(connection, suiteName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => ApexTestSuiteWrites.use(writes => writes.createSuite(connection, suiteName)),
        onSome: Effect.succeed
      })
    )
  );
  const [members, classes] = yield* Effect.all(
    [getTestsInSuite(connection, suiteId), getApexClassIds(connection, testClasses)],
    { concurrency: 'unbounded' }
  );
  const memberClassIds = HashSet.fromIterable(members.map(member => member.ApexClassId));
  const resolvedClasses = Array.dedupeWith(
    classes.map((classId, index) => ({ classId, className: testClasses[index] })),
    (left, right) => left.classId === right.classId
  );
  yield* Effect.forEach(
    resolvedClasses,
    ({ classId, className }) =>
      updateSuiteMembership(connection, suiteId, suiteName, classId, className, HashSet.has(memberClassIds, classId)),
    { discard: true }
  );
});

const toolingSuiteWrites = ApexTestSuiteWrites.of({
  createSuite: (connection, suiteName) =>
    createRecord({
      connection,
      operation: 'buildSuite',
      type: 'ApexTestSuite',
      idSchema: ApexTestSuiteId,
      fields: { TestSuiteName: suiteName }
    }).pipe(Effect.map(record => record.id)),
  createMembership: (connection, suiteId, classId) =>
    createRecord({
      connection,
      operation: 'buildSuite',
      type: 'TestSuiteMembership',
      idSchema: SalesforceId,
      fields: { ApexClassId: classId, ApexTestSuiteId: suiteId }
    }).pipe(Effect.asVoid)
});

/** Creates or extends a suite, leaving existing membership intact. */
export const buildSuite = (connection: Connection, suiteName: string, testClasses: readonly string[]) =>
  buildSuiteWith(connection, suiteName, testClasses).pipe(
    Effect.provideService(ApexTestSuiteWrites, toolingSuiteWrites)
  );

/** Resolves unpackaged names and namespace-qualified class names for suite membership. */
export const getApexClassIds = Effect.fn('Apex.getApexClassIds')(function* (
  connection: Connection,
  testClasses: readonly string[]
) {
  return yield* Effect.forEach(
    testClasses,
    testClass => {
      const { name: className, namespace: namespacePrefix } = Match.value(parseDottedName(testClass)).pipe(
        Match.tagsExhaustive({
          UnqualifiedName: ({ name }) => ({ name, namespace: undefined }),
          QualifiedName: ({ namespace, name, suffix }) => ({
            name: [name, ...suffix].join('.'),
            namespace
          })
        })
      );
      const namespaceFilter = isNotUndefined(namespacePrefix)
        ? `NamespacePrefix = '${quote(namespacePrefix)}'`
        : "(NamespacePrefix = null OR NamespacePrefix = '')";
      return queryRecords({
        connection,
        operation: 'buildSuite',
        soql: `SELECT Id FROM ApexClass WHERE Name = '${quote(className)}' AND ${namespaceFilter} LIMIT 1`,
        record: ApexClassIdQueryResponseSchema,
        tooling: true
      }).pipe(
        Effect.map(Array.head),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(
                new ApexOperationError({
                  operation: 'buildSuite',
                  message: messages.missingTestClassErr.replace('%s', testClass)
                })
              ),
            onSome: record => Effect.succeed(record.Id)
          })
        )
      );
    },
    { concurrency: 'unbounded' }
  );
});
