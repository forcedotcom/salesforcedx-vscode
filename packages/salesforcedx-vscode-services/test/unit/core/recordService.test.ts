/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import type { SObjectSaveResult } from '@salesforce/effect-schemas/api/sObject';
import { SalesforceId } from '@salesforce/effect-schemas/branded';
import { RecordService } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { expectTypeOf } from 'vitest';
import { RecordServiceLayer } from '../../../src/core/recordService.js';

const accountId = SalesforceId.make('001000000000001');
const account = { sObject: 'Account', recordId: accountId };
const Account = Schema.Struct({ Id: SalesforceId, Name: Schema.String });

const fixture = (response?: unknown) => {
  const requestGet = vi.fn().mockResolvedValue(response);
  const requestPost = vi.fn().mockResolvedValue(response);
  const requestPatch = vi.fn().mockResolvedValue(response);
  const requestDelete = vi.fn().mockResolvedValue(response);
  const connection = { requestGet, requestPost, requestPatch, requestDelete } as unknown as Connection;
  return { requestGet, requestPost, requestPatch, requestDelete, connection };
};

it('creates a Tooling PackageInstallRequest and decodes the save result', async () => {
  const saved = { id: '0Hf000000000001', success: true, errors: [] };
  const { connection, requestPost } = fixture(saved);
  const fields = { SubscriberPackageVersionKey: '04t000000000001', SecurityType: 'None' };

  const result = await Effect.runPromise(
    RecordService.use(service =>
      service.create({ connection, sObject: 'PackageInstallRequest', tooling: true, fields })
    ).pipe(Effect.provide(RecordServiceLayer))
  );
  expectTypeOf(result).toEqualTypeOf<SObjectSaveResult>();
  expect(result).toEqual(saved);
  expect(requestPost).toHaveBeenCalledExactlyOnceWith('/tooling/sobjects/PackageInstallRequest', fields);
});

it('retrieves a standard Account using the caller schema', async () => {
  const row = { Id: accountId, Name: 'Acme' };
  const { connection, requestGet } = fixture({ ...row, attributes: { type: 'Account' } });
  const result = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ ...account, connection, schema: Account })).pipe(
      Effect.provide(RecordServiceLayer)
    )
  );
  expectTypeOf(result).toEqualTypeOf<typeof Account.Type>();
  expect(result).toEqual(row);
  expect(requestGet).toHaveBeenCalledExactlyOnceWith(`/sobjects/Account/${accountId}`);
});

class AccountNamePrefix extends Context.Service<AccountNamePrefix, string>()('test/AccountNamePrefix') {}

it('supplies the caller schema decoding services when retrieving through Tooling', async () => {
  const recordId = SalesforceId.make('01p000000000001');
  const { connection, requestGet } = fixture({ Name: 'Example' });
  const schema = Schema.Struct({ Name: Schema.String }).pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect(({ Name }) => Effect.map(AccountNamePrefix, prefix => `${prefix}${Name}`)),
      encode: SchemaGetter.transform(Name => ({ Name }))
    })
  );
  const result = await Effect.runPromise(
    RecordService.use(service =>
      service.retrieve({ connection, sObject: 'ApexClass', recordId, tooling: true, schema })
    ).pipe(Effect.provide(RecordServiceLayer), Effect.provideService(AccountNamePrefix, 'Prefix: '))
  );

  expect(result).toBe('Prefix: Example');
  expect(requestGet).toHaveBeenCalledExactlyOnceWith(`/tooling/sobjects/ApexClass/${recordId}`);
});

it('updates Tooling ApexDebuggerSession status and normalizes the 204 response', async () => {
  const { connection, requestPatch } = fixture();
  const recordId = SalesforceId.make('07aXX0000000002');
  const fields = { Status: 'Detach' };
  const result = await Effect.runPromise(
    RecordService.use(service =>
      service.update({ connection, sObject: 'ApexDebuggerSession', recordId, tooling: true, fields })
    ).pipe(Effect.provide(RecordServiceLayer))
  );

  expectTypeOf(result).toEqualTypeOf<SObjectSaveResult>();
  expect(result).toEqual({ id: recordId, success: true, errors: [] });
  expect(requestPatch).toHaveBeenCalledExactlyOnceWith(`/tooling/sobjects/ApexDebuggerSession/${recordId}`, fields);
});

it('deletes through standard REST with tooling false and normalizes the 204 response', async () => {
  const { connection, requestDelete } = fixture();
  const result = await Effect.runPromise(
    RecordService.use(service => service.destroy({ ...account, connection, tooling: false })).pipe(
      Effect.provide(RecordServiceLayer)
    )
  );

  expect(result).toEqual({ id: accountId, success: true, errors: [] });
  expect(requestDelete).toHaveBeenCalledExactlyOnceWith(`/sobjects/Account/${accountId}`);
});

it('preserves jsforce REST rejection codes and field details', async () => {
  const { connection, requestPost } = fixture();
  const data = { message: 'Required field missing', errorCode: 'REQUIRED_FIELD_MISSING', fields: ['Name'] };
  const cause = Object.assign(new Error(data.message), { errorCode: data.errorCode, data });
  requestPost.mockRejectedValue(cause);

  const failure = await Effect.runPromise(
    RecordService.use(service => service.create({ connection, sObject: 'Account', fields: {} })).pipe(
      Effect.flip,
      Effect.provide(RecordServiceLayer)
    )
  );
  expect(failure).toMatchObject({ _tag: 'RecordRequestError', ...data, cause });
});

it.each(['create', 'update', 'destroy'] as const)(
  'fails a rejected %s save result with all record errors',
  async method => {
    const errors = [{ statusCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Invalid name', fields: ['Name'] }];
    const { connection } = fixture({ success: false, errors });
    const options = { ...account, connection, fields: { Name: 'Invalid' } };
    const failure = await Effect.runPromise(
      RecordService.use(service => service[method](options)).pipe(Effect.flip, Effect.provide(RecordServiceLayer))
    );

    expect(failure).toMatchObject({ _tag: 'RecordRejectedError', errors, message: 'Invalid name' });
  }
);

it('fails when the retrieved record does not match the caller schema', async () => {
  const { connection } = fixture({ Id: accountId, Name: 12 });
  const failure = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ ...account, connection, schema: Account })).pipe(
      Effect.flip,
      Effect.provide(RecordServiceLayer)
    )
  );

  expect(failure._tag).toBe('SchemaError');
});

it('fails when a successful create response does not match the save-result schema', async () => {
  const { connection } = fixture({ id: 'not a Salesforce ID', success: true, errors: [] });
  const failure = await Effect.runPromise(
    RecordService.use(service => service.create({ connection, sObject: 'Account', fields: { Name: 'Acme' } })).pipe(
      Effect.flip,
      Effect.provide(RecordServiceLayer)
    )
  );

  expect(failure._tag).toBe('SchemaError');
});
