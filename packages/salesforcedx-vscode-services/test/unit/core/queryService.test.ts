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
const queryPath = `/query?q=${encodeURIComponent(soql)}`;
const nextRecordsUrl = '/services/data/v67.0/query/next';
const nextPagePath = '/query/next';
const Account = Schema.Struct({ Id: Schema.String, Name: Schema.String });
const firstRecord = { Id: '001', Name: 'First', attributes: { type: 'Account' } };
const nextRecord = { Id: '002', Name: 'Second', attributes: { type: 'Account' } };
const fixture = (first: unknown, next: unknown = { totalSize: 2, done: true, records: [nextRecord] }) => {
  const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(next);
  const tooling = { query: vi.fn().mockResolvedValue(first), queryMore: vi.fn().mockResolvedValue(next) };
  const connection = { request, tooling } as unknown as Connection;
  const getConnection = vi.fn(() => Effect.succeed(connection));
  const getConnectionForOrg = vi.fn(() => Effect.succeed(connection));
  const layer = QueryServiceLayer.pipe(
    Layer.provide(Layer.mock(ConnectionService, { getConnection, getConnectionForOrg }))
  );
  const acquire = QueryService.use(service => service.query({ soql }, Account));
  const collect = acquire.pipe(Effect.flatMap(result => Stream.runCollect(result.records)));
  return { request, tooling, layer, acquire, collect };
};
const page = { totalSize: 2, done: false, nextRecordsUrl, records: [firstRecord] };

it('decodes records, preserves first-page totalSize and lazily follows the captured query API', async () => {
  const { layer, acquire, request } = fixture(page, { totalSize: 99, done: true, records: [nextRecord] });
  const result = await Effect.runPromise(acquire.pipe(Effect.provide(layer)));
  expect(result.totalSize).toBe(2);
  expect(request).toHaveBeenCalledExactlyOnceWith(queryPath);
  expect(await Effect.runPromise(Stream.runCollect(result.records))).toEqual([
    { Id: '001', Name: 'First' },
    { Id: '002', Name: 'Second' }
  ]);
  expect(request.mock.calls).toEqual([[queryPath], [nextPagePath]]);
});

it('stops at the caller limit without requesting another page', async () => {
  const { layer, acquire, request } = fixture(page);
  expect(
    await Effect.runPromise(
      acquire.pipe(
        Effect.flatMap(result => result.records.pipe(Stream.take(1), Stream.runCollect)),
        Effect.provide(layer)
      )
    )
  ).toEqual([{ Id: '001', Name: 'First' }]);
  expect(request).toHaveBeenCalledExactlyOnceWith(queryPath);
});

it('requests REST queryAll for scanAll and follows its continuation', async () => {
  const { layer, request } = fixture(page);
  await Effect.runPromise(
    QueryService.use(service => service.query({ soql, scanAll: true }, Account)).pipe(
      Effect.flatMap(result => Stream.runCollect(result.records)),
      Effect.provide(layer)
    )
  );
  expect(request.mock.calls).toEqual([[`/queryAll?q=${encodeURIComponent(soql)}`], [nextPagePath]]);
});

it('uses Tooling for all pages and forwards ALL ROWS as scanAll', async () => {
  const { layer, tooling, request } = fixture(page);
  await Effect.runPromise(
    QueryService.use(service => service.query({ soql, tooling: true, scanAll: true }, Account)).pipe(
      Effect.flatMap(result => Stream.runCollect(result.records)),
      Effect.provide(layer)
    )
  );
  expect(tooling.query).toHaveBeenCalledExactlyOnceWith(soql, { scanAll: true });
  expect(tooling.queryMore).toHaveBeenCalledExactlyOnceWith(nextRecordsUrl);
  expect(request).not.toHaveBeenCalled();
});

it('preserves attributes and nested values for Schema.Unknown', async () => {
  const record = { ...firstRecord, Contacts: { records: [{ Name: 'Pat' }] } };
  const { layer } = fixture({ totalSize: 1, done: true, records: [record] });
  expect(
    await Effect.runPromise(
      QueryService.use(service => service.query({ soql }, Schema.Unknown)).pipe(
        Effect.flatMap(result => Stream.runCollect(result.records)),
        Effect.provide(layer)
      )
    )
  ).toEqual([record]);
});

it.each([{ totalSize: 0 }, { totalSize: 0, done: true, records: [] }])(
  'decodes an empty REST result %j',
  async body => {
    const { layer, acquire, request } = fixture(body);
    const result = await Effect.runPromise(acquire.pipe(Effect.provide(layer)));
    expect(result.totalSize).toBe(0);
    expect(await Effect.runPromise(Stream.runCollect(result.records))).toEqual([]);
    expect(request).toHaveBeenCalledExactlyOnceWith(queryPath);
  }
);

const malformed = [
  { totalSize: 14 },
  { totalSize: 0, done: false },
  { totalSize: 0, done: true, nextRecordsUrl, records: [] },
  { totalSize: 0, done: true, nextRecordsUrl: undefined, records: [] },
  { totalSize: 0, records: null },
  { totalSize: 1, done: false, records: [] },
  { totalSize: 1, done: false, nextRecordsUrl: '', records: [] },
  { totalSize: 1, done: true, nextRecordsUrl, records: [] },
  { totalSize: 1, done: true, nextRecordsUrl: '', records: [] },
  { totalSize: 1, nextRecordsUrl, records: [] },
  { totalSize: 1, records: [firstRecord] },
  { totalSize: '1', done: true, records: [] },
  { totalSize: 1, done: true, records: [{ Id: 1, Name: 'Invalid' }] }
];
it.each(malformed)('rejects malformed raw REST first page %j with SchemaError', async body => {
  const { layer, acquire, request } = fixture(body);
  const error = await Effect.runPromise(acquire.pipe(Effect.flip, Effect.provide(layer)));
  expect(error._tag).toBe('SchemaError');
  expect(request).toHaveBeenCalledExactlyOnceWith(queryPath);
});

it.each(malformed)('rejects malformed raw REST continuation %j with SchemaError', async body => {
  const { layer, collect, request } = fixture(page, body);
  const error = await Effect.runPromise(collect.pipe(Effect.flip, Effect.provide(layer)));
  expect(error._tag).toBe('SchemaError');
  expect(request.mock.calls).toEqual([[queryPath], [nextPagePath]]);
});

describe.each(['first', 'later'] as const)('%s page transport failures', location => {
  const fixtureWithFailure = (failure: unknown) => {
    const { layer, collect, request } = fixture(page);
    request.mockReset();
    if (location === 'later') request.mockResolvedValueOnce(page);
    request.mockRejectedValueOnce(failure);
    return collect.pipe(Effect.flip, Effect.provide(layer));
  };
  it.each([
    { failure: { message: 'unexpected token', errorCode: 'MALFORMED_QUERY', statusCode: 400 }, tag: SoqlError },
    {
      failure: { message: 'No such column', errorCode: 'INVALID_FIELD', data: { fields: ['Bogus__c'] } },
      tag: FieldError
    }
  ])('preserves base error refinement $failure.errorCode', async ({ failure, tag }) => {
    const error = await Effect.runPromise(fixtureWithFailure(failure));
    expect(error).toBeInstanceOf(tag);
    expect(error).toMatchObject({ soql, errorCode: failure.errorCode, statusCode: 400, message: failure.message });
  });

  it('retains an unrecognized SDK failure as the unknown error cause', async () => {
    const failure = new Error('SDK transport failed');
    const error = await Effect.runPromise(fixtureWithFailure(failure));
    expect(error._tag).toBe('UnknownError');
    expect('cause' in error && error.cause).toBe(failure);
  });
});
