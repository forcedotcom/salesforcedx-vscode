/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Option from 'effect/Option';
import { isNotUndefined, isNumber, isReadonlyObject, isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import type * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { nls } from '../i18n/index.js';
import { MAX_NUM_LOGS } from '../logs/constants.js';
import { causeMessage } from './errors.js';
import { ApexLogBodyFetchError, ApexLogQueryError, ApexOperationError } from './schema/errors.js';
import {
  EffectApexLogGetOptionsSchema,
  ListLogsOptionsSchema,
  OptionalApexLogCountSchema,
  type ApexLogResult,
  type DecodedListLogsOptions,
  type EffectApexLogGetOptions,
  type ListLogsOptions,
  type LogStreamEvent
} from './schema/logs.js';
import { ApexLogPageSchema, type ApexLogListItem, type ApexLogRecord } from './schema/wire/logs.js';

const operationError = (operation: string, cause: unknown, message = causeMessage(cause)) =>
  new ApexOperationError({ operation, message, cause: causeMessage(cause) });

const toSoqlTimestamp = (value: string) => DateTime.makeUnsafe(Date.parse(value)).pipe(DateTime.formatIso);

const buildListLogsQuery = (options?: DecodedListLogsOptions): string => {
  const userIds = options?.userIds ?? [];
  const userIdCondition =
    userIds.length > 0
      ? `LogUserId IN (${userIds.map(id => `'${id.replaceAll("'", "''")}'`).join(',')})`
      : options?.userId
        ? `LogUserId = '${options.userId.replaceAll("'", "''")}'`
        : undefined;
  const operationCondition = options?.operationContains
    ? `Operation LIKE '%${options.operationContains.replaceAll("'", "''")}%'`
    : undefined;
  const afterCondition = options?.startTimeAfter
    ? `StartTime >= ${toSoqlTimestamp(options.startTimeAfter)}`
    : undefined;
  const beforeCondition = options?.startTimeBefore
    ? `StartTime <= ${toSoqlTimestamp(options.startTimeBefore)}`
    : undefined;
  const cursorCondition = options?.cursor
    ? isUndefined(options.cursor.id)
      ? `StartTime >= ${toSoqlTimestamp(options.cursor.startTime)}`
      : `(StartTime > ${toSoqlTimestamp(options.cursor.startTime)} OR (StartTime = ${toSoqlTimestamp(options.cursor.startTime)} AND Id > '${options.cursor.id.replaceAll("'", "''")}'))`
    : undefined;
  const conditions = [userIdCondition, operationCondition, afterCondition, beforeCondition, cursorCondition].filter(
    isNotUndefined
  );
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  const orderBy = options?.orderBy ?? (options?.cursor ? 'ASC' : 'DESC');
  const limit = isUndefined(options?.limit) ? '' : ` LIMIT ${options.limit}`;
  return `SELECT Id, Application, DurationMilliseconds, Location, LogLength, LogUserId, LogUser.Name, Operation, Request, StartTime, Status FROM ApexLog${where} ORDER BY StartTime ${orderBy}, Id ${orderBy}${limit}`;
};

const streamLogPagesForSoql = (connection: Connection, soql: string) => {
  const initialNextRecordsUrl: string | undefined = undefined;
  return Stream.paginate<string | undefined, readonly ApexLogListItem[], ApexLogQueryError | Schema.SchemaError, never>(
    initialNextRecordsUrl,
    nextRecordsUrl =>
      Effect.tryPromise({
        try: () =>
          Promise.resolve(
            isUndefined(nextRecordsUrl) ? connection.tooling.query(soql) : connection.tooling.queryMore(nextRecordsUrl)
          ),
        catch: cause => new ApexLogQueryError({ soql, message: causeMessage(cause), cause })
      }).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(ApexLogPageSchema)),
        Effect.map(page => [[page.records], page.done ? Option.none() : Option.some(page.nextRecordsUrl)] as const)
      )
  );
};

const streamLogPages = (connection: Connection, options?: ListLogsOptions) =>
  Schema.decodeUnknownEffect(ListLogsOptionsSchema)(options ?? {}).pipe(
    Effect.map(decodedOptions => streamLogPagesForSoql(connection, buildListLogsQuery(decodedOptions)))
  );

/** Lists logs using the caller's connection, following Tooling API query pages. */
export const listLogs = Effect.fn('Apex.listLogs')(function* (connection: Connection, options?: ListLogsOptions) {
  return yield* collectLogs(connection, options);
});

const collectLogs = (connection: Connection, options: ListLogsOptions | undefined) =>
  streamLogPages(connection, options).pipe(
    Effect.flatMap(pages => pages.pipe(Stream.flatMap(Stream.fromIterable), Stream.runCollect))
  );

/** Lists CLI log records, validating the count and applying the CLI's maximum. */
export const getLogRecords = Effect.fn('Apex.getLogRecords')(function* (connection: Connection, numberOfLogs?: number) {
  const count = yield* Schema.decodeUnknownEffect(OptionalApexLogCountSchema)(numberOfLogs).pipe(
    Effect.mapError(cause => operationError('listLogs', cause, nls.localize('numLogsError')))
  );
  const options = isUndefined(count) ? {} : { limit: Math.min(count, MAX_NUM_LOGS) };
  return yield* collectLogs(connection, options);
});

export const logBodyPath = (logId: ApexLogListItem['Id']) => `/tooling/sobjects/ApexLog/${logId}/Body`;

export const getLogBody = Effect.fn('Apex.getLogBody')((connection: Connection, logId: ApexLogListItem['Id']) =>
  Effect.tryPromise({
    try: () =>
      connection.request({
        method: 'GET',
        url: logBodyPath(logId)
      }),
    catch: cause =>
      new ApexLogBodyFetchError({ message: `Failed to fetch ApexLog body: ${causeMessage(cause)}`, cause })
  }).pipe(Effect.map(body => (isString(body) ? body : String(body))))
);

/** Writes the body through a host-provided Effect implementation. */
export type ApexLogWriter<E = never, R = never> = (fileName: string, body: string) => Effect.Effect<string, E, R>;

export const getLogIds = Effect.fn('Apex.getLogIds')(function* (connection: Connection, options: unknown) {
  const decoded = yield* Schema.decodeUnknownEffect(EffectApexLogGetOptionsSchema)(options).pipe(
    Effect.mapError(cause => {
      if (!isReadonlyObject(options) || isNotUndefined(options.dateRange)) return operationError('getLogs', cause);
      if (isUndefined(options.logId) && isUndefined(options.numberOfLogs)) {
        return operationError('getLogs', options, nls.localize('missingInfoLogError'));
      }
      return isNumber(options.numberOfLogs)
        ? operationError('getLogs', cause, nls.localize('numLogsError'))
        : operationError('getLogs', cause);
    })
  );
  // Narrow the whole options union so the remaining branch still guarantees a log ID.
  type CountOptions = Extract<typeof decoded, { numberOfLogs: number }>;
  type IdOptions = Extract<typeof decoded, { logId: ApexLogListItem['Id'] }>;
  const hasDateRange = (value: typeof decoded): value is Extract<typeof decoded, { dateRange: unknown }> =>
    isNotUndefined(value.dateRange);
  const hasNumberOfLogs = (value: typeof decoded): value is CountOptions | (IdOptions & { numberOfLogs: number }) =>
    isNotUndefined(value.numberOfLogs);
  if (hasDateRange(decoded)) {
    return yield* listLogs(connection, decoded.dateRange).pipe(Effect.map(records => records.map(record => record.Id)));
  }
  if (hasNumberOfLogs(decoded)) {
    return yield* getLogRecords(connection, decoded.numberOfLogs).pipe(
      Effect.map(records => records.map(record => record.Id))
    );
  }
  return [decoded.logId];
});

export const getLogsByIds = Effect.fn('Apex.getLogsByIds')(function* <E, R>(
  connection: Connection,
  logIds: readonly ApexLogListItem['Id'][],
  writeLog?: ApexLogWriter<E, R>
) {
  const logs: ApexLogResult[] = yield* Effect.forEach(
    logIds,
    logId => getLogBody(connection, logId).pipe(Effect.map(log => ({ logId, log }))),
    { concurrency: MAX_NUM_LOGS }
  );
  if (isUndefined(writeLog)) return logs;
  return yield* Effect.forEach(
    logs,
    ({ logId, log }) => writeLog(`${logId}.log`, log).pipe(Effect.map(logPath => ({ logId, log, logPath }))),
    { concurrency: MAX_NUM_LOGS }
  );
});

/** Retrieves selected logs and optionally writes each body through the caller's writer. */
export const getLogs = Effect.fn('Apex.getLogs')(
  <E = never, R = never>(connection: Connection, options: EffectApexLogGetOptions, writeLog?: ApexLogWriter<E, R>) =>
    getLogIds(connection, options).pipe(Effect.flatMap(logIds => getLogsByIds(connection, logIds, writeLog)))
);

export type StreamLogsOptions<R = never, ScheduleOutput = unknown> = {
  /** Receives the void poll result; the caller-defined schedule output is ignored. */
  readonly schedule: Schedule.Schedule<ScheduleOutput, void, never, R>;
  /** None skips this poll. The initial poll is index 0; later polls follow the schedule. */
  readonly pollOptions?: (pollIndex: number) => Effect.Effect<Option.Option<ListLogsOptions>, never, R>;
  /** Host-owned filtering/deduplication happens before requesting a body. */
  readonly filterLogs?: (logs: readonly ApexLogRecord[]) => Effect.Effect<readonly ApexLogRecord[], never, R>;
};

const queryErrorEvent = (error: Extract<LogStreamEvent, { readonly _tag: 'QueryError' }>['error']): LogStreamEvent => ({
  _tag: 'QueryError',
  error
});

const pollLogs = <R, ScheduleOutput>(
  connection: Connection,
  options: StreamLogsOptions<R, ScheduleOutput>,
  filters: ListLogsOptions
) => {
  const orderedFilters = { ...filters, orderBy: filters.orderBy ?? 'ASC' };
  return Stream.unwrap(streamLogPages(connection, orderedFilters)).pipe(
    Stream.mapEffect(logs => (isUndefined(options.filterLogs) ? Effect.succeed(logs) : options.filterLogs(logs))),
    Stream.flatMap(Stream.fromIterable),
    Stream.mapEffect(log =>
      getLogBody(connection, log.Id).pipe(
        Effect.map((body): LogStreamEvent => ({ _tag: 'Log', log, body })),
        Effect.catchTag('ApexLogBodyFetchError', error =>
          Effect.succeed<LogStreamEvent>({ _tag: 'BodyError', log, error })
        )
      )
    ),
    Stream.catchTags({
      ApexLogQueryError: error => pipe(error, queryErrorEvent, Stream.succeed),
      SchemaError: error => pipe(error, queryErrorEvent, Stream.succeed)
    })
  );
};

/** Polls immediately, then on schedule. Request failures are events so later polls and bodies still run. */
export const streamLogs = <R, ScheduleOutput>(connection: Connection, options: StreamLogsOptions<R, ScheduleOutput>) =>
  Stream.fromEffectSchedule(Effect.void, options.schedule).pipe(
    Stream.zipWithIndex,
    Stream.mapEffect(([, index]) => options.pollOptions?.(index) ?? Effect.succeed(Option.some({}))),
    Stream.filterMap(value => Result.fromOption(value, () => undefined)),
    Stream.flatMap(filters => pollLogs(connection, options, filters))
  );
