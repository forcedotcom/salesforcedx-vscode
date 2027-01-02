/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  readAsyncTestResults,
  buildAsyncPayload,
  buildSyncPayload,
  buildSuiteWith,
  ApexOperationError,
  ApexResponseDecodeError,
  ApexTestSuiteId,
  ApexTestSuiteWrites,
  ApexToolingMutationError,
  AsyncTestOptionsSchema,
  causeMessage,
  formatHumanReport,
  FileOutput,
  getTestsInSuite,
  retrieveAllSuites,
  retrieveSuiteId,
  runTestAsynchronous,
  runTestSynchronous,
  TestResultSchema,
  writeResultFiles
} from '@salesforce/apex-node/effect';
import { NodeFileOutputLayer } from '@salesforce/apex-node/effect/node';
import {
  ApexTestService,
  ConnectionService,
  FsService,
  RecordService,
  TargetOrgRef
} from '@salesforce/vscode-services/v2';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { isTagged } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { type URI } from 'vscode-uri';
import { ConnectionHost } from './connectionHost.js';
import { makePreventOrgChangesWithConnection } from './targetOrgGuard.js';

const invalidMutationResponse = (cause: Schema.SchemaError) =>
  new ApexResponseDecodeError({
    operation: 'buildSuite',
    message: 'Invalid Tooling mutation response',
    cause: cause.message
  });

const RecordSuiteWritesLayer = Layer.effect(
  ApexTestSuiteWrites,
  Effect.gen(function* () {
    const recordService = yield* RecordService;
    const createSuiteRecord = (options: Omit<Parameters<typeof recordService.create>[0], 'tooling'>) =>
      recordService.create({ ...options, tooling: true }).pipe(
        Effect.map(record => record.id),
        Effect.catchTags({
          RecordRequestError: ({ message }) =>
            Effect.fail(new ApexOperationError({ operation: 'buildSuite', message, cause: message })),
          RecordRejectedError: ({ errors }) =>
            Effect.fail(
              new ApexToolingMutationError({
                operation: 'buildSuite',
                message: `Tooling buildSuite returned errors: ${errors.map(causeMessage).join('; ')}`
              })
            ),
          SchemaError: error => error.pipe(invalidMutationResponse, Effect.fail)
        })
      );
    return ApexTestSuiteWrites.of({
      createSuite: (connection, suiteName) =>
        createSuiteRecord({ connection, sObject: 'ApexTestSuite', fields: { TestSuiteName: suiteName } }).pipe(
          Effect.flatMap(id =>
            Schema.decodeUnknownEffect(ApexTestSuiteId)(id).pipe(Effect.mapError(invalidMutationResponse))
          )
        ),
      createMembership: (connection, suiteId, classId) =>
        createSuiteRecord({
          connection,
          sObject: 'TestSuiteMembership',
          fields: { ApexClassId: classId, ApexTestSuiteId: suiteId }
        }).pipe(Effect.asVoid)
    });
  })
);

export const ApexTestServiceLayer = Layer.effect(
  ApexTestService,
  Effect.gen(function* () {
    const connectionService = yield* ConnectionService;
    const fsService = yield* FsService;
    const fileOutput = yield* FileOutput;
    const suiteWrites = yield* ApexTestSuiteWrites;
    const orgRef = yield* TargetOrgRef;
    const host = yield* ConnectionHost;
    const preventOrgChanges = makePreventOrgChangesWithConnection(host.messages.orgChanged);
    return {
      readTestResult: Effect.fn('ApexTestService.readTestResult')((uri: URI) =>
        fsService
          .readFile(uri)
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(TestResultSchema))))
      ),
      buildAsyncPayload: Effect.fn('ApexTestService.buildAsyncPayload')(
        (options: Parameters<typeof buildAsyncPayload>[1]) =>
          connectionService.getConnection().pipe(
            Effect.flatMap(connection => buildAsyncPayload(connection, options)),
            Effect.flatMap(Schema.decodeUnknownEffect(AsyncTestOptionsSchema))
          )
      ),
      buildSyncPayload: Effect.fn('ApexTestService.buildSyncPayload')(
        (options: Parameters<typeof buildSyncPayload>[1]) =>
          connectionService.getConnection().pipe(Effect.flatMap(connection => buildSyncPayload(connection, options)))
      ),
      runTestSynchronous: Effect.fn('ApexTestService.runTestSynchronous')(
        (options: Parameters<typeof runTestSynchronous>[1], codeCoverage = false) =>
          connectionService
            .getConnection()
            .pipe(Effect.flatMap(connection => runTestSynchronous(connection, options, codeCoverage)))
      ),
      retrieveAllSuites: Effect.fn('ApexTestService.retrieveAllSuites')(() =>
        connectionService.getConnection().pipe(Effect.flatMap(retrieveAllSuites))
      ),
      getTestsInSuite: Effect.fn('ApexTestService.getTestsInSuite')((suiteName: string) =>
        connectionService.getConnection().pipe(
          Effect.flatMap(connection =>
            retrieveSuiteId(connection, suiteName).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () =>
                    Effect.fail(
                      new ApexOperationError({
                        operation: 'getTestsInSuite',
                        message: `Test suite not found: ${suiteName}`
                      })
                    ),
                  onSome: id => getTestsInSuite(connection, id)
                })
              )
            )
          )
        )
      ),
      buildSuite: Effect.fn('ApexTestService.buildSuite')((suiteName: string, classes: readonly string[]) =>
        preventOrgChanges(connection => buildSuiteWith(connection, suiteName, classes)).pipe(
          Effect.provideService(ConnectionService, connectionService),
          Effect.provideService(TargetOrgRef, orgRef),
          Effect.provideService(ApexTestSuiteWrites, suiteWrites),
          // Keep the existing public error union while surfacing the org-change message.
          Effect.catchTag('InactiveOrgOperationError', ({ message }) =>
            Effect.fail(new ApexOperationError({ operation: 'buildSuite', message }))
          )
        )
      ),
      runTestAsynchronous: Effect.fn('ApexTestService.runTestAsynchronous')(function* (
        options: Parameters<typeof runTestAsynchronous>[1],
        codeCoverage = false
      ) {
        const connection = yield* connectionService.getConnection();
        const startTime = yield* Clock.currentTimeMillis;
        const run = yield* runTestAsynchronous(connection, options);
        return {
          ...run,
          stream: run.stream.pipe(
            Stream.mapEffect(event =>
              readAsyncTestResults(connection, run.id, startTime, isTagged('Result')(event) && codeCoverage).pipe(
                Effect.map(snapshot => ({ ...event, snapshot }))
              )
            )
          )
        };
      }),
      formatHumanReport,
      writeResultFiles: Effect.fn('ApexTestService.writeResultFiles')(function* (
        result: Parameters<typeof writeResultFiles>[0],
        outputDir: URI,
        config: Omit<Parameters<typeof writeResultFiles>[1], 'dirPath'>,
        options?: Parameters<typeof writeResultFiles>[2]
      ) {
        // NodeFileOutput's fs imports use the established VS Code workspace FS aliases on web.
        return yield* writeResultFiles(
          result,
          { ...config, dirPath: yield* fsService.uriToPath(outputDir) },
          options
        ).pipe(Effect.provideService(FileOutput, fileOutput));
      })
    };
  })
).pipe(Layer.provide(Layer.mergeAll(NodeFileOutputLayer, RecordSuiteWritesLayer)));
