/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { EffectApexLogGetOptions } from '../effect/schema/logs.js';
import { type Connection, Logger, type Org } from '@salesforce/core';
import type { ApexLogId } from '@salesforce/effect-schemas/ids';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isTagged, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import * as path from 'node:path';
import { CoreFileOutput } from '../effect/coreFileOutput';
import { causeMessage } from '../effect/errors';
import { FileOutput } from '../effect/fileOutput';
import { getLogRecords as getEffectLogRecords, getLogs as getEffectLogs, streamLogs } from '../effect/logs.js';
import { ApexOperationError } from '../effect/schema/errors.js';
import { nls } from '../i18n';
import { createFile } from '../utils/fileSystemHandler';
import { ensureTraceFlags, getLogUserId } from '../utils/traceFlags';
import { LOG_TIMER_LENGTH_MINUTES } from './constants';
import { type ApexLogGetOptions, type LogRecord, type LogResult } from './types';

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

export class LogService {
  private readonly connection: Connection;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  public async getLogs(options: ApexLogGetOptions): Promise<LogResult[]> {
    const effectOptions: EffectApexLogGetOptions | undefined = isUndefined(options.logId)
      ? isUndefined(options.numberOfLogs)
        ? undefined
        : { numberOfLogs: options.numberOfLogs }
      : isUndefined(options.numberOfLogs)
        ? { logId: options.logId }
        : { logId: options.logId, numberOfLogs: options.numberOfLogs };
    if (isUndefined(effectOptions)) throw new Error(nls.localize('missingInfoLogError'));
    const outputDir = options.outputDir;
    const writeLog = isUndefined(outputDir)
      ? undefined
      : (fileName: string, body: string) =>
          createFile(path.join(outputDir, fileName), body).pipe(Effect.provideService(FileOutput, CoreFileOutput));
    const logs = await runLogOperation(getEffectLogs(this.connection, effectOptions, writeLog));
    return logs.map(({ log, logPath }) => (isUndefined(logPath) ? { log } : { log, logPath }));
  }

  public async getLogRecords(numberOfLogs?: number): Promise<LogRecord[]> {
    return runLogOperation(getEffectLogRecords(this.connection, numberOfLogs));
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
