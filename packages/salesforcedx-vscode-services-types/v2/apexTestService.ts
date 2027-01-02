/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ConnectionError } from './connectionService.js';
import type { FsServiceError, InactiveOrgOperationError } from './errors.js';
import type { RecordError } from './recordService.js';
import type * as Apex from '@salesforce/apex-node/effect';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import type { URI } from 'vscode-uri';

type Connected<F> = F extends (connection: never, ...args: infer A) => Effect.Effect<infer S, infer E, infer R>
  ? (...args: A) => Effect.Effect<S, E | ConnectionError, R>
  : never;
type Run = Effect.Success<ReturnType<typeof Apex.runTestAsynchronous>>;
type Snapshot = Effect.Success<ReturnType<typeof Apex.readAsyncTestResults>>;
type RunEvent = Stream.Success<Run['stream']>;
type SuiteBuildError = Apex.ApexOperationError | Apex.ApexResponseDecodeError | RecordError | InactiveOrgOperationError;

export class ApexTestService extends Context.Service<
  ApexTestService,
  {
    readonly readTestResult: (
      uri: URI
    ) => Effect.Effect<typeof Apex.TestResultSchema.Type, FsServiceError | Schema.SchemaError>;
    readonly buildAsyncPayload: (
      options: Parameters<typeof Apex.buildAsyncPayload>[1]
    ) => Effect.Effect<Apex.AsyncTestOptions, ConnectionError | Schema.SchemaError>;
    readonly buildSyncPayload: Connected<typeof Apex.buildSyncPayload>;
    readonly runTestSynchronous: Connected<typeof Apex.runTestSynchronous>;
    readonly retrieveAllSuites: Connected<typeof Apex.retrieveAllSuites>;
    readonly getTestsInSuite: (
      suiteName: string
    ) => Effect.Effect<
      Effect.Success<ReturnType<typeof Apex.getTestsInSuite>>,
      Effect.Error<ReturnType<typeof Apex.getTestsInSuite>> | ConnectionError
    >;
    readonly buildSuite: (
      suiteName: string,
      classes: readonly string[]
    ) => Effect.Effect<void, SuiteBuildError | ConnectionError>;
    readonly runTestAsynchronous: (
      options: Apex.AsyncTestOptions,
      codeCoverage?: boolean
    ) => Effect.Effect<
      Omit<Run, 'stream'> & {
        readonly stream: Stream.Stream<
          RunEvent & { readonly snapshot: Snapshot },
          Stream.Error<Run['stream']> | Effect.Error<ReturnType<typeof Apex.readAsyncTestResults>>,
          Stream.Services<Run['stream']>
        >;
      },
      Effect.Error<ReturnType<typeof Apex.runTestAsynchronous>> | ConnectionError,
      Effect.Services<ReturnType<typeof Apex.runTestAsynchronous>>
    >;
    readonly formatHumanReport: typeof Apex.formatHumanReport;
    readonly writeResultFiles: (
      result: Parameters<typeof Apex.writeResultFiles>[0],
      outputDir: URI,
      config: Omit<Parameters<typeof Apex.writeResultFiles>[1], 'dirPath'>,
      options?: Parameters<typeof Apex.writeResultFiles>[2]
    ) => Effect.Effect<
      Effect.Success<ReturnType<typeof Apex.writeResultFiles>>,
      Effect.Error<ReturnType<typeof Apex.writeResultFiles>> | FsServiceError
    >;
  }
>()('@salesforce/vscode-services/v2/ApexTestService') {}
