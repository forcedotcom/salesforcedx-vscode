/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import { ConnectionService, FieldError, QueryService, SoqlError } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { QueryServiceLayer } from '../../../src/core/queryService.js';

const soql = 'SELECT Id, Name FROM Account';
const nextRecordsUrl = '/services/data/v67.0/query/next';
const Account = Schema.Struct({ Id: Schema.String, Name: Schema.String });
const firstRecord = { Id: '001', Name: 'First', attributes: { type: 'Account' } };
const nextRecord = { Id: '002', Name: 'Second', attributes: { type: 'Account' } };
const fixture = (first: unknown, next: unknown = { totalSize: 2, done: true, records: [nextRecord] }) => {
  const query = vi.fn().mockResolvedValue(first);
  const queryMore = vi.fn().mockResolvedValue(next);
  const tooling = { query: vi.fn().mockResolvedValue(first), queryMore: vi.fn().mockResolvedValue(next) };
  const connection = { query, queryMore, tooling } as unknown as Connection;
  const getConnection = vi.fn(() => Effect.succeed(connection));
  const getConnectionForOrg = vi.fn(() => Effect.succeed(connection));
  const layer = QueryServiceLayer.pipe(
    Layer.provide(Layer.mock(ConnectionService, { getConnection, getConnectionForOrg }))
  );
  const acquire = QueryService.use(service => service.query({ soql }, Account));
  const collect = acquire.pipe(Effect.flatMap(result => Stream.runCollect(result.records)));
  return { query, queryMore, tooling, layer, acquire, collect };
};
const page = { totalSize: 2, done: false, nextRecordsUrl, records: [firstRecord] };

it('decodes records, preserves first-page totalSize and lazily follows the captured query API', async () => {
  const { layer, acquire, query, queryMore } = fixture(page, { totalSize: 99, done: true, records: [nextRecord] });
  const result = await Effect.runPromise(acquire.pipe(Effect.provide(layer)));
  expect(result.totalSize).toBe(2);
  expect(query).toHaveBeenCalledExactlyOnceWith(soql, { scanAll: false });
  expect(queryMore).not.toHaveBeenCalled();
  expect(await Effect.runPromise(Stream.runCollect(result.records))).toEqual([
    { Id: '001', Name: 'First' },
    { Id: '002', Name: 'Second' }
  ]);
  expect(queryMore).toHaveBeenCalledExactlyOnceWith(nextRecordsUrl);
});

it('stops at the caller limit without requesting another page', async () => {
  const { layer, acquire, queryMore } = fixture(page);
  expect(
    await Effect.runPromise(
      acquire.pipe(
        Effect.flatMap(result => result.records.pipe(Stream.take(1), Stream.runCollect)),
        Effect.provide(layer)
      )
    )
  ).toEqual([{ Id: '001', Name: 'First' }]);
  expect(queryMore).not.toHaveBeenCalled();
});

it('uses Tooling for all pages and forwards ALL ROWS as scanAll', async () => {
  const { layer, tooling, query, queryMore } = fixture(page);
  await Effect.runPromise(
    QueryService.use(service => service.query({ soql, tooling: true, scanAll: true }, Account)).pipe(
      Effect.flatMap(result => Stream.runCollect(result.records)),
      Effect.provide(layer)
    )
  );
  expect(tooling.query).toHaveBeenCalledExactlyOnceWith(soql, { scanAll: true });
  expect(tooling.queryMore).toHaveBeenCalledExactlyOnceWith(nextRecordsUrl);
  expect(query).not.toHaveBeenCalled();
  expect(queryMore).not.toHaveBeenCalled();
});

it('preserves attributes and nested values for Schema.Unknown', async () => {
  const record = { ...firstRecord, Contacts: { records: [{ Name: 'Pat' }] } };
  const { layer } = fixture({ totalSize: 1, records: [record] });
  expect(
    await Effect.runPromise(
      QueryService.use(service => service.query({ soql }, Schema.Unknown)).pipe(
        Effect.flatMap(result => Stream.runCollect(result.records)),
        Effect.provide(layer)
      )
    )
  ).toEqual([record]);
});

it('defaults omitted done and records for count-only pages', async () => {
  const { layer, acquire, queryMore } = fixture({ totalSize: 14 });
  const result = await Effect.runPromise(acquire.pipe(Effect.provide(layer)));
  expect(result.totalSize).toBe(14);
  expect(await Effect.runPromise(Stream.runCollect(result.records))).toEqual([]);
  expect(queryMore).not.toHaveBeenCalled();
});

const malformed = [
  { totalSize: 1, done: false, records: [] },
  { totalSize: 1, done: false, nextRecordsUrl: '', records: [] },
  { totalSize: 1, done: true, nextRecordsUrl, records: [] },
  { totalSize: 1, nextRecordsUrl, records: [] },
  { totalSize: '1', done: true, records: [] },
  { totalSize: 1, done: true, records: [{ Id: 1, Name: 'Invalid' }] }
];
it.each(malformed)('rejects malformed first page %j with SchemaError', async body => {
  const { layer, acquire, queryMore } = fixture(body);
  const error = await Effect.runPromise(acquire.pipe(Effect.flip, Effect.provide(layer)));
  expect(error._tag).toBe('SchemaError');
  expect(queryMore).not.toHaveBeenCalled();
});

it.each(malformed)('rejects malformed lazy page %j with SchemaError', async body => {
  const { layer, collect, queryMore } = fixture(page, body);
  const error = await Effect.runPromise(collect.pipe(Effect.flip, Effect.provide(layer)));
  expect(error._tag).toBe('SchemaError');
  expect(queryMore).toHaveBeenCalledExactlyOnceWith(nextRecordsUrl);
});

describe.each(['first', 'later'] as const)('%s page transport failures', location => {
  it.each([
    { failure: { message: 'unexpected token', errorCode: 'MALFORMED_QUERY', statusCode: 400 }, tag: SoqlError },
    {
      failure: { message: 'No such column', errorCode: 'INVALID_FIELD', data: { fields: ['Bogus__c'] } },
      tag: FieldError
    }
  ])('preserves base error refinement $failure.errorCode', async ({ failure, tag }) => {
    const { layer, collect, query, queryMore } = fixture(page);
    (location === 'first' ? query : queryMore).mockRejectedValue(failure);
    const error = await Effect.runPromise(collect.pipe(Effect.flip, Effect.provide(layer)));
    expect(error).toBeInstanceOf(tag);
    expect(error).toMatchObject({ soql, errorCode: failure.errorCode, statusCode: 400, message: failure.message });
  });

  it('retains an unrecognized SDK failure as the unknown error cause', async () => {
    const failure = new Error('SDK transport failed');
    const { layer, collect, query, queryMore } = fixture(page);
    (location === 'first' ? query : queryMore).mockRejectedValue(failure);
    const error = await Effect.runPromise(collect.pipe(Effect.flip, Effect.provide(layer)));
    expect(error._tag).toBe('UnknownError');
    expect('cause' in error && error.cause).toBe(failure);
  });
});
