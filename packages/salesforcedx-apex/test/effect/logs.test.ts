/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { FileOutputError } from '../../src/effect/fileOutput';
import { apexLogId } from '../schemaHelpers';
import { UserId } from '@salesforce/effect-schemas/ids';
import { getLogBody, getLogRecords, getLogs, listLogs, streamLogs } from '../../src/effect/logs';
import type { EffectApexLogGetOptions } from '../../src/effect/schema/logs';

const firstUserId = Schema.decodeUnknownSync(UserId)('0053t000007OxppAAC');
const secondUserId = Schema.decodeUnknownSync(UserId)('0053t000007OxppAAD');
const userIds = [firstUserId, secondUserId];
const log = (id: string) => ({
  Id: apexLogId(`07L${id.padStart(12, '0')}AAA`),
  LogLength: 10,
  StartTime: '2026-10-23T12:00:00.000Z',
  Status: 'Success'
});
const makeConnection = () => {
  const query = vi.fn().mockResolvedValue({ totalSize: 0, done: true, records: [] });
  const queryMore = vi.fn();
  const request = vi.fn().mockResolvedValue('body');
  const connection = {
    tooling: { query, queryMore },
    request,
    instanceUrl: 'https://example.my.salesforce.com',
    getApiVersion: () => '67.0'
  } as unknown as Connection;
  return { connection, query, queryMore, request };
};

describe('Effect Apex logs', () => {
  it('uses user ID arrays, preserves filters, and orders logs without an arbitrary result limit', async () => {
    const { connection, query } = makeConnection();
    await Effect.runPromise(listLogs(connection));
    expect(query.mock.calls[0][0]).toBe(
      'SELECT Id, Application, DurationMilliseconds, Location, LogLength, LogUserId, LogUser.Name, Operation, Request, StartTime, Status FROM ApexLog ORDER BY StartTime DESC, Id DESC'
    );
    await Effect.runPromise(
      listLogs(connection, {
        userIds,
        operationContains: "execute'Anonymous",
        startTimeAfter: '2026-10-23T00:00:00.000Z'
      })
    );
    expect(query.mock.calls[1][0]).toContain(
      "WHERE LogUserId IN ('0053t000007OxppAAC','0053t000007OxppAAD') AND Operation LIKE '%execute''Anonymous%' AND StartTime >= 2026-10-23T00:00:00.000Z ORDER BY StartTime DESC, Id DESC"
    );
    await Effect.runPromise(listLogs(connection, { userIds: [firstUserId] }));
    expect(query.mock.calls[2][0]).toContain(
      "WHERE LogUserId IN ('0053t000007OxppAAC') ORDER BY StartTime DESC, Id DESC"
    );
    await Effect.runPromise(
      listLogs(connection, {
        startTimeAfter: '2026-10-23T00:00:00.000Z',
        cursor: { startTime: '2026-10-23T12:00:00.000Z', id: log('cursor').Id },
        orderBy: 'ASC'
      })
    );
    expect(query.mock.calls[3][0]).toContain(
      `StartTime >= 2026-10-23T00:00:00.000Z AND (StartTime > 2026-10-23T12:00:00.000Z OR (StartTime = 2026-10-23T12:00:00.000Z AND Id > '${log('cursor').Id}')) ORDER BY StartTime ASC, Id ASC`
    );
    await Effect.runPromise(
      listLogs(connection, { cursor: { startTime: '2026-10-23T12:00:00.000Z' }, orderBy: 'ASC' })
    );
    expect(query.mock.calls[4][0]).toContain(
      'WHERE StartTime >= 2026-10-23T12:00:00.000Z ORDER BY StartTime ASC, Id ASC'
    );
  });

  it('uses userId when userIds is empty and lets a nonempty userIds take precedence', async () => {
    const { connection, query } = makeConnection();
    await Effect.runPromise(listLogs(connection, { userId: firstUserId }));
    await Effect.runPromise(listLogs(connection, { userId: firstUserId, userIds: [secondUserId] }));
    expect(query.mock.calls[0][0]).toContain(`WHERE LogUserId = '${firstUserId}'`);
    expect(query.mock.calls[1][0]).toContain(`WHERE LogUserId IN ('${secondUserId}')`);
    expect(query.mock.calls[1][0]).not.toContain(`LogUserId = '${firstUserId}'`);
  });

  it('follows pages and normalizes nullable optional fields', async () => {
    const { connection, query, queryMore } = makeConnection();
    query.mockResolvedValue({ totalSize: 2, done: false, nextRecordsUrl: '/next', records: [log('1')] });
    queryMore.mockResolvedValue({ totalSize: 2, done: true, records: [{ ...log('2'), LogUser: null }] });
    const records = await Effect.runPromise(listLogs(connection));
    expect(records).toEqual([log('1'), log('2')]);
    expect(records[1]).not.toHaveProperty('LogUser');
    expect(queryMore).toHaveBeenCalledWith('/next');
  });

  it('omits null log fields and preserves arbitrary LogUser attributes', async () => {
    const { connection, query } = makeConnection();
    const attributes = { type: 'User', retries: 2, active: true, optional: null, nested: { values: [1, 'two'] } };
    query.mockResolvedValue({
      totalSize: 1,
      done: true,
      records: [
        {
          ...log('1'),
          Application: null,
          DurationMilliseconds: null,
          Location: null,
          LogUserId: null,
          LogUser: { Name: null, attributes },
          Operation: null,
          Request: null
        }
      ]
    });

    const [record] = await Effect.runPromise(getLogRecords(connection));

    expect(Object.keys(record).toSorted()).toEqual([...Object.keys(log('1')), 'LogUser'].toSorted());
    expect(record.LogUser).toEqual({ attributes });
    expect(record.LogUser).not.toHaveProperty('Name');
  });

  it.each(['not-a-date', '2026-99-99', 'Infinity', ''])(
    'rejects invalid log filter dates %j before querying',
    async date => {
      const { connection, query } = makeConnection();
      for (const options of [{ startTimeAfter: date }, { cursor: { startTime: date } }]) {
        expect(await Effect.runPromise(Effect.flip(listLogs(connection, options)))).toMatchObject({
          _tag: 'SchemaError'
        });
      }
      expect(query).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['2026-10-23', '2026-10-23'],
    ['October 23, 2026 12:00:00 GMT', '2026-10-23T12:00:00.000Z']
  ])('preserves Date.parse-compatible log dates %s', async (date, expected) => {
    const { connection, query } = makeConnection();
    await Effect.runPromise(listLogs(connection, { startTimeAfter: date, cursor: { startTime: date } }));
    expect(query).toHaveBeenCalledWith(expect.stringContaining(`StartTime >= ${expected}`));
  });

  it('fails decoding a continuing page without a nonempty nextRecordsUrl', async () => {
    const { connection, query } = makeConnection();
    query.mockResolvedValue({ totalSize: 2, done: false, records: [log('1')] });
    expect(await Effect.runPromise(Effect.flip(listLogs(connection)))).toMatchObject({ _tag: 'SchemaError' });
  });

  it('rejects malformed user IDs before querying', async () => {
    const { connection, query } = makeConnection();
    expect(await Effect.runPromise(Effect.flip(listLogs(connection, { userIds: ['005invalid'] })))).toMatchObject({
      _tag: 'SchemaError'
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a valid Salesforce ID with the wrong ApexLog prefix', async () => {
    const { connection, query } = makeConnection();
    query.mockResolvedValue({ totalSize: 1, done: true, records: [{ ...log('1'), Id: firstUserId }] });
    expect(await Effect.runPromise(Effect.flip(listLogs(connection)))).toMatchObject({ _tag: 'SchemaError' });
    expect(
      await Effect.runPromise(
        Effect.flip(
          listLogs(connection, {
            cursor: { startTime: '2026-10-23T12:00:00.000Z', id: firstUserId }
          })
        )
      )
    ).toMatchObject({ _tag: 'SchemaError' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('preserves request causes and reports malformed records', async () => {
    const { connection, query } = makeConnection();
    const cause = { message: 'Invalid field', errorCode: 'INVALID_FIELD', fields: ['Operation'] };
    query.mockRejectedValueOnce(cause);
    expect(await Effect.runPromise(Effect.flip(listLogs(connection)))).toMatchObject({
      _tag: 'ApexLogQueryError',
      cause,
      soql: expect.stringContaining('FROM ApexLog')
    });
    query.mockResolvedValue({ totalSize: 1, done: true, records: [{ Id: 'invalid' }] });
    expect(await Effect.runPromise(Effect.flip(listLogs(connection)))).toMatchObject({ _tag: 'SchemaError' });
  });

  it('retrieves bodies and preserves string conversion and tagged failures', async () => {
    const { connection, request } = makeConnection();
    const logId = log('body').Id;
    request.mockResolvedValueOnce(123);
    expect(await Effect.runPromise(getLogBody(connection, logId))).toBe('123');
    expect(request).toHaveBeenCalledWith({
      method: 'GET',
      url: `/tooling/sobjects/ApexLog/${logId}/Body`
    });
    const cause = new Error('body unavailable');
    request.mockRejectedValueOnce(cause);
    expect(await Effect.runPromise(Effect.flip(getLogBody(connection, logId)))).toMatchObject({
      _tag: 'ApexLogBodyFetchError',
      message: 'Failed to fetch ApexLog body: body unavailable',
      cause
    });
  });

  it('keeps CLI record fields, validates counts, and caps record queries at 25', async () => {
    const { connection, query } = makeConnection();
    query.mockResolvedValue({
      totalSize: 1,
      done: true,
      records: [
        {
          ...log('1'),
          Application: 'ApexUI',
          DurationMilliseconds: 4,
          Location: 'SystemLog',
          LogUserId: firstUserId,
          LogUser: { Name: 'Test User', attributes: { type: 'User' } },
          Operation: 'executeAnonymous',
          Request: 'API'
        }
      ]
    });
    const records = await Effect.runPromise(getLogRecords(connection, 27));
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('Location, LogLength, LogUserId, LogUser.Name, Operation, Request, StartTime')
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining('LIMIT 25'));
    expect(records[0]).toMatchObject({
      Location: 'SystemLog',
      LogUserId: firstUserId,
      Request: 'API',
      LogUser: { Name: 'Test User', attributes: { type: 'User' } }
    });
    expect(await Effect.runPromise(Effect.flip(getLogRecords(connection, 0)))).toMatchObject({
      _tag: 'ApexOperationError',
      message: 'Expected number of logs to be greater than 0.'
    });
  });

  it('retrieves bodies and invokes an injected writer, with count selection taking precedence over ID', async () => {
    const { connection, query, request } = makeConnection();
    query.mockResolvedValue({ totalSize: 1, done: true, records: [log('1')] });
    request.mockResolvedValue('body');
    const writeLog = vi.fn((fileName: string, body: string) => Effect.succeed(`/logs/${fileName}:${body}`));
    const results = await Effect.runPromise(
      getLogs(connection, { logId: log('ignored').Id, numberOfLogs: 2 }, writeLog)
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining('LIMIT 2'));
    expect(request).toHaveBeenCalledWith({ method: 'GET', url: `/tooling/sobjects/ApexLog/${log('1').Id}/Body` });
    expect(writeLog).toHaveBeenCalledWith(`${log('1').Id}.log`, 'body');
    expect(results).toEqual([{ logId: log('1').Id, log: 'body', logPath: `/logs/${log('1').Id}.log:body` }]);
  });

  it('preserves an injected writer error', async () => {
    const { connection, request } = makeConnection();
    request.mockResolvedValue('body');
    const writeLog = () =>
      Effect.fail(new FileOutputError({ operation: 'writeFile', path: '/logs/log.log', message: 'disk full' }));
    const error = await Effect.runPromise(Effect.flip(getLogs(connection, { logId: log('1').Id }, writeLog)));
    expect(error._tag).toBe('FileOutputError');
    expect(error.message).toBe('disk full');
  });

  it('requires either a log ID or a record count', async () => {
    const { connection, query } = makeConnection();
    expect(await Effect.runPromise(Effect.flip(getLogs(connection, {} as EffectApexLogGetOptions)))).toMatchObject({
      _tag: 'ApexOperationError',
      message: 'To retrieve logs, specify the log ID or the number of logs.'
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('keeps polling after query/body failures and filters before fetching bodies', async () => {
    const { connection, query, request } = makeConnection();
    query.mockRejectedValueOnce(new Error('query unavailable')).mockResolvedValue({
      totalSize: 3,
      done: true,
      records: [log('skip'), log('bad'), log('good')]
    });
    request.mockRejectedValueOnce(new Error('body unavailable'));
    const events = await Effect.runPromise(
      streamLogs(connection, {
        schedule: Schedule.recurs(1),
        filterLogs: logs => Effect.succeed(logs.filter(item => item.Id !== log('skip').Id))
      }).pipe(Stream.runCollect)
    );
    expect(events.map(event => event._tag)).toEqual(['QueryError', 'BodyError', 'Log']);
    expect(request.mock.calls.map(([options]) => options.url.split('/').at(-2))).toEqual([
      log('bad').Id,
      log('good').Id
    ]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('lets the caller gate polls and update filters without ending the schedule', async () => {
    const { connection, query } = makeConnection();
    await Effect.runPromise(
      streamLogs(connection, {
        schedule: Schedule.recurs(2),
        pollOptions: index =>
          Effect.succeed(
            index === 1 ? Option.none() : Option.some({ userIds: [index === 0 ? firstUserId : secondUserId] })
          )
      }).pipe(Stream.runDrain)
    );
    expect(query.mock.calls.map(([soql]) => soql.match(/LogUserId IN \('([^']+)'\)/)[1])).toEqual([
      '0053t000007OxppAAC',
      '0053t000007OxppAAD'
    ]);
  });

  it('accepts a schedule with a void output rather than a counter', async () => {
    const { connection, query } = makeConnection();
    await Effect.runPromise(streamLogs(connection, { schedule: Schedule.once }).pipe(Stream.runDrain));
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('follows Tooling API pages to retrieve every matching log, despite a failed body', async () => {
    const { connection, query, queryMore, request } = makeConnection();
    query.mockResolvedValue({ totalSize: 2, done: false, nextRecordsUrl: '/next', records: [log('1')] });
    queryMore.mockResolvedValue({ totalSize: 2, done: true, records: [log('2')] });
    request.mockRejectedValueOnce(new Error('body unavailable'));
    const events = await Effect.runPromise(
      streamLogs(connection, { schedule: Schedule.recurs(0) }).pipe(Stream.runCollect)
    );
    expect(events).toMatchObject([
      { _tag: 'BodyError', log: { Id: log('1').Id } },
      { _tag: 'Log', log: { Id: log('2').Id } }
    ]);
    expect(query.mock.calls[0][0]).not.toContain(' LIMIT ');
    expect(queryMore).toHaveBeenCalledWith('/next');
  });

  it('emits completed pages before reporting a later queryMore failure', async () => {
    const { connection, query, queryMore } = makeConnection();
    query.mockResolvedValue({ totalSize: 2, done: false, nextRecordsUrl: '/next', records: [log('1')] });
    queryMore.mockRejectedValue(new Error('queryMore unavailable'));
    const events = await Effect.runPromise(
      streamLogs(connection, { schedule: Schedule.recurs(0) }).pipe(Stream.runCollect)
    );
    expect(events.map(event => event._tag)).toEqual(['Log', 'QueryError']);
    expect(queryMore).toHaveBeenCalledWith('/next');
  });
  it('interrupts in-flight body retrieval without emitting a log', async () => {
    const { connection, query, request } = makeConnection();
    query.mockResolvedValue({ totalSize: 1, done: true, records: [log('pending')] });
    const events = vi.fn();
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        request.mockImplementation(() => {
          Effect.runSync(Deferred.succeed(started, undefined));
          return new Promise<string>(() => {});
        });
        const fiber = yield* streamLogs(connection, { schedule: Schedule.recurs(0) }).pipe(
          Stream.runForEach(event => Effect.sync(() => events(event))),
          Effect.forkChild
        );
        yield* Deferred.await(started);
        yield* Fiber.interrupt(fiber);
      })
    );
    expect(events).not.toHaveBeenCalled();
  });
});
