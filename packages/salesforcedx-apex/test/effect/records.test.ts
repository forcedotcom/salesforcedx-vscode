/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Schema from 'effect/Schema';
import { createRecord, deleteRecord, queryRecords, updateRecord } from '../../src/effect/records.js';
import { ApexTestSuiteId, SalesforceId } from '../../src/effect/schema/salesforceId.js';
import { RecordSaveResultSchema } from '../../src/effect/schema/wire/records.js';

const RecordSchema = Schema.Struct({ Name: Schema.String });

describe('RecordSaveResultSchema', () => {
  const saveResultSchema = RecordSaveResultSchema(SalesforceId);

  it('decodes successful writes with their record ID', () => {
    expect(
      Schema.decodeUnknownSync(saveResultSchema)({
        success: true,
        id: '7dl000000000001',
        errors: []
      })
    ).toEqual({ success: true, id: '7dl000000000001', errors: [] });
  });

  it('decodes failed writes with errors and no record ID', () => {
    expect(
      Schema.decodeUnknownSync(saveResultSchema)({
        success: false,
        errors: [{ message: 'bad field', statusCode: 'INVALID_FIELD' }]
      })
    ).toEqual({ success: false, errors: [{ message: 'bad field', statusCode: 'INVALID_FIELD' }] });
  });

  it.each([
    { success: true, errors: [] },
    { success: false, errors: [] },
    { success: false, id: null, errors: [{ message: 'bad field' }] },
    { success: false, id: '7dl000000000001', errors: [{ message: 'bad field' }] }
  ])('rejects malformed SaveResult branches: %j', result => {
    expect(Schema.decodeUnknownExit(saveResultSchema)(result)._tag).toBe('Failure');
  });
});

describe('deleteRecord', () => {
  it('returns the validated SaveResult instead of discarding its ID', async () => {
    const id = Schema.decodeUnknownSync(SalesforceId)('7dl000000000001');
    const deleteSpy = vi.fn(async () => ({ success: true as const, id, errors: [] }));
    const connection = { tooling: { delete: deleteSpy } } as unknown as Connection;

    const result = await Effect.runPromise(
      deleteRecord({
        connection,
        operation: 'deleteDebugLevel',
        type: 'DebugLevel',
        recordId: id,
        idSchema: SalesforceId
      })
    );

    expect(result).toEqual({ success: true, id, errors: [] });
    expect(deleteSpy).toHaveBeenCalledExactlyOnceWith('DebugLevel', id);
  });
});

describe('Tooling mutations', () => {
  it.each(['create', 'update', 'delete'] as const)('rejects failed %s SaveResults', async method => {
    const request = vi.fn(async () => ({ success: false, errors: [{ message: 'bad field' }] }));
    const connection = { tooling: { [method]: request } } as unknown as Connection;
    const params = {
      connection,
      operation: 'writeRecord',
      type: 'DebugLevel',
      recordId: Schema.decodeUnknownSync(SalesforceId)('7dl000000000001'),
      fields: { DeveloperName: 'test' },
      idSchema: SalesforceId
    };
    const effect = Match.value(method).pipe(
      Match.when('create', () => createRecord(params)),
      Match.when('update', () => updateRecord(params)),
      Match.when('delete', () => deleteRecord(params)),
      Match.exhaustive
    );
    expect(await Effect.runPromise(effect.pipe(Effect.flip))).toMatchObject({
      _tag: 'ApexToolingMutationError',
      operation: 'writeRecord',
      message: 'Tooling writeRecord returned errors: [object Object]'
    });
  });

  it('rejects successful creates with the wrong record ID type', async () => {
    const connection = {
      tooling: { create: vi.fn(async () => ({ success: true, id: '7dl000000000001', errors: [] })) }
    } as unknown as Connection;
    expect(
      await Effect.runPromise(
        createRecord({
          connection,
          operation: 'createSuite',
          type: 'ApexTestSuite',
          fields: {},
          idSchema: ApexTestSuiteId
        }).pipe(Effect.flip)
      )
    ).toMatchObject({ _tag: 'ApexResponseDecodeError' });
  });
});

describe('queryRecords pagination', () => {
  it.each([
    { done: false, totalSize: 2, records: [{ Name: 'first' }] },
    { done: true, nextRecordsUrl: '', totalSize: 1, records: [{ Name: 'first' }] },
    { totalSize: 1, records: [{ Name: 'first' }] },
    { done: true, totalSize: 2, records: [{ Name: 1 }] }
  ])('rejects malformed raw REST query pages: %j', async page => {
    const connection = { request: vi.fn().mockResolvedValue(page) } as unknown as Connection;
    expect(
      await Effect.runPromise(
        queryRecords({
          connection,
          operation: 'testQuery',
          soql: 'SELECT Name FROM Account',
          record: RecordSchema
        }).pipe(Effect.flip)
      )
    ).toMatchObject({ _tag: 'ApexResponseDecodeError' });
  });

  it.each([
    ['REST', false],
    ['Tooling', true]
  ] as const)('follows the cursor for %s queries', async (_name, tooling) => {
    const soql = 'SELECT Name FROM Account';
    const nextRecordsUrl = '/services/data/v67.0/query/next-page';
    const first = {
      done: false,
      nextRecordsUrl,
      totalSize: 2,
      records: [{ Name: 'first' }]
    };
    const next = { done: true, totalSize: 2, records: [{ Name: 'second' }] };
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    const toolingApi = { query: vi.fn().mockResolvedValue(first), queryMore: vi.fn().mockResolvedValue(next) };
    const connection = { request, tooling: toolingApi } as unknown as Connection;

    const result = await Effect.runPromise(
      queryRecords({
        connection,
        operation: 'testQuery',
        soql,
        record: RecordSchema,
        tooling
      })
    );

    expect(result).toEqual([{ Name: 'first' }, { Name: 'second' }]);
    if (tooling) {
      expect(toolingApi.query).toHaveBeenCalledExactlyOnceWith(soql);
      expect(toolingApi.queryMore).toHaveBeenCalledExactlyOnceWith(nextRecordsUrl);
      expect(request).not.toHaveBeenCalled();
    } else {
      expect(request.mock.calls).toEqual([[`/query?q=${encodeURIComponent(soql)}`], ['/query/next-page']]);
      expect(toolingApi.query).not.toHaveBeenCalled();
      expect(toolingApi.queryMore).not.toHaveBeenCalled();
    }
  });
});
