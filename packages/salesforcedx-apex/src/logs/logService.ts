/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ApexLogGetOptions, ApexLogGetStreamOptions, LogRecord, LogResult, LogStreamResult } from './types';
import * as NodeStream from '@effect/platform-node/NodeStream';
import { type Connection, Logger, type Org, SFDX_HTTP_HEADERS } from '@salesforce/core';
import type { ApexLogId } from '@salesforce/effect-schemas/ids';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as HttpClientResponse from 'effect/http/HttpClientResponse';
import * as Option from 'effect/Option';
import { isNotNullish, isTagged, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import * as path from 'node:path';
import { CoreFileOutput } from '../effect/coreFileOutput';
import { causeMessage } from '../effect/errors';
import { FileOutput } from '../effect/fileOutput';
import {
  getLogRecords as getEffectLogRecords,
  getLogIds,
  getLogsByIds,
  logBodyPath,
  streamLogs
} from '../effect/logs.js';
import { ApexOperationError } from '../effect/schema/errors.js';
import { nls } from '../i18n';
import { createFile } from '../utils/fileSystemHandler';
import { ensureTraceFlags, getLogUserId } from '../utils/traceFlags';
import { LOG_TIMER_LENGTH_MINUTES } from './constants';

const runLogOperation = async <A, E>(operation: Effect.Effect<A, E>): Promise<A> => {
  const result = await operation.pipe(Effect.result, Effect.runPromise);
  return Result.match(result, {
    onFailure: error => {
      throw new Error(causeMessage(error));
    },
    onSuccess: value => value
  });
};

const waitForSigint = Effect.callback<void>(resume => {
  const stop = () => resume(Effect.void);
  process.once('SIGINT', stop);
  return Effect.sync(() => {
    process.off('SIGINT', stop);
  });
});

const tailError = (cause: unknown) => new ApexOperationError({ operation: 'tail', message: causeMessage(cause) });

// JSforce's request promise buffers the full response even when its stream is consumed.
const streamLogBody = (connection: Connection, logId: typeof ApexLogId.Type) =>
  HttpClientResponse.stream(
    HttpClient.HttpClient.use(client => {
      const request = HttpClientRequest.get(`${connection.baseUrl()}${logBodyPath(logId)}`, {
        headers: SFDX_HTTP_HEADERS
      });
      return client
        .pipe(HttpClient.withScope, HttpClient.filterStatusOk)
        .execute(
          isNotNullish(connection.accessToken)
            ? request.pipe(HttpClientRequest.bearerToken(connection.accessToken))
            : request
        );
    })
  ).pipe(
    Stream.scoped,
    Stream.provide(FetchHttpClient.layer),
    Stream.provideService(FetchHttpClient.RequestInit, { redirect: 'error' }),
    NodeStream.toReadableNever
  );

export class LogService {
  private readonly connection: Connection;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  public async getLogs(options: ApexLogGetStreamOptions): Promise<LogStreamResult[]>;
  public async getLogs(options: ApexLogGetOptions & { stream?: false }): Promise<LogResult[]>;
  public async getLogs(
    options: ApexLogGetStreamOptions | (ApexLogGetOptions & { stream?: false })
  ): Promise<LogStreamResult[] | LogResult[]> {
    if (options.stream) {
      const logIds = await runLogOperation(getLogIds(this.connection, options));
      if (logIds.length > 0) await this.connection.refreshAuth();
      return logIds.map(logId => ({ logId, logStream: streamLogBody(this.connection, logId) }));
    }
    const outputDir = options.outputDir;
    const writeLog = isUndefined(outputDir)
      ? undefined
      : (fileName: string, body: string) =>
          createFile(path.join(outputDir, fileName), body).pipe(Effect.provideService(FileOutput, CoreFileOutput));
    const logs = await runLogOperation(
      getLogIds(this.connection, options).pipe(
        Effect.flatMap(logIds => getLogsByIds(this.connection, logIds, writeLog))
      )
    );
    return logs.map(({ log, logPath }) => (isUndefined(logPath) ? { log } : { log, logPath }));
  }

  public async getLogRecords(numberOfLogs?: number, options?: { localStartTime?: boolean }): Promise<LogRecord[]> {
    const records = await runLogOperation(getEffectLogRecords(this.connection, numberOfLogs));
    if (!options?.localStartTime) return records;
    const zone = DateTime.zoneMakeLocal();
    return records.map(record =>
      Option.match(DateTime.make(Date.parse(record.StartTime)), {
        onNone: () => record,
        onSome: time => ({ ...record, StartTime: time.pipe(DateTime.setZone(zone), DateTime.formatIsoOffset) })
      })
    );
  }

  public async tail(org: Org, tailer?: (log: string) => void): Promise<void> {
    const connection = this.connection;
    await runLogOperation(
      Effect.gen(function* () {
        const startedAt = yield* DateTime.now;
        const logger = yield* Effect.promise(() => Logger.child('apexLogApi', { tag: 'tail' }));
        const userId = yield* Effect.tryPromise({
          try: () => getLogUserId(org.getConnection()),
          catch: tailError
        });
        const delivered = new Set<typeof ApexLogId.Type>();
        // Keep the lower bound fixed: logs may become visible out of StartTime/Id order.
        // Only successful deliveries are remembered, so a failed page or body can be retried.
        yield* streamLogs(connection, {
          schedule: Schedule.spaced(Duration.seconds(2)),
          pollOptions: () => Effect.succeed(Option.some({ userId, startTimeAfter: DateTime.formatIso(startedAt) })),
          filterLogs: logs => Effect.sync(() => logs.filter(log => !delivered.has(log.Id)))
        }).pipe(
          Stream.runForEach(event => {
            if (!isTagged('Log')(event)) return Effect.sync(() => logger.debug(event.error.message));
            if (delivered.has(event.log.Id)) return Effect.void;
            return Effect.tryPromise({
              try: async () => tailer?.(event.body),
              catch: tailError
            }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  delivered.add(event.log.Id);
                })
              )
            );
          })
        );
      }).pipe(
        Effect.timeoutOrElse({
          duration: Duration.minutes(LOG_TIMER_LENGTH_MINUTES),
          orElse: () => Effect.fail(tailError(nls.localize('tailTimeout')))
        }),
        Effect.raceFirst(waitForSigint)
      )
    );
  }

  public async prepareTraceFlag(requestedDebugLevel: string): Promise<void> {
    await ensureTraceFlags(this.connection, requestedDebugLevel);
  }
}
