/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import type { SObjectSaveResult } from '@salesforce/effect-schemas/api/sObject';
import { SalesforceId } from '@salesforce/effect-schemas/branded';
import {
  ConnectionService,
  InactiveOrgOperationError,
  NoTargetOrgConfiguredError,
  OrgId,
  RecordService,
  type RecordError
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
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
  const getConnection = vi.fn<ConnectionService['Service']['getConnection']>(() => Effect.succeed(connection));
  const layer = RecordServiceLayer.pipe(Layer.provide(Layer.mock(ConnectionService, { getConnection })));
  return { requestGet, requestPost, requestPatch, requestDelete, getConnection, layer };
};

it('creates a Tooling PackageInstallRequest and decodes the save result', async () => {
  const saved = { id: '0Hf000000000001', success: true, errors: [] };
  const { layer, getConnection, requestPost } = fixture(saved);
  const fields = { SubscriberPackageVersionKey: '04t000000000001', SecurityType: 'None' };

  const result = await Effect.runPromise(
    RecordService.use(service => service.create({ sObject: 'PackageInstallRequest', tooling: true, fields })).pipe(
      Effect.provide(layer)
    )
  );
  expectTypeOf(result).toEqualTypeOf<SObjectSaveResult>();
  expect(result).toEqual(saved);
  expect(getConnection).toHaveBeenCalledExactlyOnceWith();
  expect(requestPost).toHaveBeenCalledExactlyOnceWith('/tooling/sobjects/PackageInstallRequest', fields);
});

it('retrieves a standard Account using the caller schema', async () => {
  const row = { Id: accountId, Name: 'Acme' };
  const { layer, getConnection, requestGet } = fixture({ ...row, attributes: { type: 'Account' } });
  const result = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ ...account, schema: Account })).pipe(Effect.provide(layer))
  );
  expectTypeOf(result).toEqualTypeOf<typeof Account.Type>();
  expect(result).toEqual(row);
  expect(getConnection).toHaveBeenCalledExactlyOnceWith();
  expect(requestGet).toHaveBeenCalledExactlyOnceWith(`/sobjects/Account/${accountId}`);
});

class AccountNamePrefix extends Context.Service<AccountNamePrefix, string>()('test/AccountNamePrefix') {}

it('supplies the caller schema decoding services when retrieving through Tooling', async () => {
  const recordId = SalesforceId.make('01p000000000001');
  const { layer, requestGet } = fixture({ Name: 'Example' });
  const schema = Schema.Struct({ Name: Schema.String }).pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect(({ Name }) => Effect.map(AccountNamePrefix, prefix => `${prefix}${Name}`)),
      encode: SchemaGetter.transform(Name => ({ Name }))
    })
  );
  const result = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ sObject: 'ApexClass', recordId, tooling: true, schema })).pipe(
      Effect.provide(layer),
      Effect.provideService(AccountNamePrefix, 'Prefix: ')
    )
  );

  expect(result).toBe('Prefix: Example');
  expect(requestGet).toHaveBeenCalledExactlyOnceWith(`/tooling/sobjects/ApexClass/${recordId}`);
});

it('updates Tooling ApexDebuggerSession status and normalizes the 204 response', async () => {
  const { layer, getConnection, requestPatch } = fixture();
  const recordId = SalesforceId.make('07aXX0000000002');
  const fields = { Status: 'Detach' };
  const result = await Effect.runPromise(
    RecordService.use(service =>
      service.update({ sObject: 'ApexDebuggerSession', recordId, tooling: true, fields })
    ).pipe(Effect.provide(layer))
  );

  expectTypeOf(result).toEqualTypeOf<SObjectSaveResult>();
  expect(result).toEqual({ id: recordId, success: true, errors: [] });
  expect(getConnection).toHaveBeenCalledExactlyOnceWith();
  expect(requestPatch).toHaveBeenCalledExactlyOnceWith(`/tooling/sobjects/ApexDebuggerSession/${recordId}`, fields);
});

it('deletes through standard REST with tooling false and normalizes the 204 response', async () => {
  const { layer, getConnection, requestDelete } = fixture();
  const result = await Effect.runPromise(
    RecordService.use(service => service.destroy({ ...account, tooling: false })).pipe(Effect.provide(layer))
  );

  expect(result).toEqual({ id: accountId, success: true, errors: [] });
  expect(getConnection).toHaveBeenCalledExactlyOnceWith();
  expect(requestDelete).toHaveBeenCalledExactlyOnceWith(`/sobjects/Account/${accountId}`);
});

it('propagates the missing default org failure without making a request', async () => {
  const { layer, getConnection, requestGet } = fixture();
  const missing = new NoTargetOrgConfiguredError({ message: 'No default org' });
  getConnection.mockReturnValue(Effect.fail(missing));

  const failure = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ ...account, schema: Account })).pipe(
      Effect.flip,
      Effect.provide(layer)
    )
  );
  expect(failure).toBe(missing);
  expect(getConnection).toHaveBeenCalledExactlyOnceWith();
  expect(requestGet).not.toHaveBeenCalled();
});

it('adds the inactive-org error channel only for org-bound calls', async () => {
  const orgId = OrgId.make('00D000000000001');
  const inactive = new InactiveOrgOperationError({ expectedOrgId: orgId, message: 'Target org changed' });
  const layer = RecordServiceLayer.pipe(
    Layer.provide(Layer.mock(ConnectionService, { getConnectionForOrg: () => Effect.fail(inactive) }))
  );
  const failures = await Effect.runPromise(
    RecordService.use(service => {
      const unbound = [
        service.create({ ...account, fields: {} }),
        service.retrieve({ ...account, schema: Account }),
        service.update({ ...account, fields: {} }),
        service.destroy(account)
      ] as const;
      expectTypeOf(Effect.all(unbound)).toExtend<
        Effect.Effect<unknown, Exclude<RecordError, InactiveOrgOperationError>>
      >();
      const target = { ...account, orgId };
      const bound = [
        service.create({ ...target, fields: {} }).pipe(Effect.flip),
        service.retrieve({ ...target, schema: Account }).pipe(Effect.flip),
        service.update({ ...target, fields: {} }).pipe(Effect.flip),
        service.destroy(target).pipe(Effect.flip)
      ] as const;
      expectTypeOf<Effect.Success<(typeof bound)[number]>>().toEqualTypeOf<RecordError | InactiveOrgOperationError>();
      return Effect.all(bound);
    }).pipe(Effect.provide(layer))
  );
  expect(failures).toEqual([inactive, inactive, inactive, inactive]);
});

it('preserves jsforce REST rejection codes and field details', async () => {
  const { layer, requestPost } = fixture();
  const data = { message: 'Required field missing', errorCode: 'REQUIRED_FIELD_MISSING', fields: ['Name'] };
  const cause = Object.assign(new Error(data.message), { errorCode: data.errorCode, data });
  requestPost.mockRejectedValue(cause);

  const failure = await Effect.runPromise(
    RecordService.use(service => service.create({ sObject: 'Account', fields: {} })).pipe(
      Effect.flip,
      Effect.provide(layer)
    )
  );
  expect(failure).toMatchObject({ _tag: 'RecordRequestError', ...data, cause });
});

it.each(['create', 'update', 'destroy'] as const)(
  'fails a rejected %s save result with all record errors',
  async method => {
    const errors = [{ statusCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Invalid name', fields: ['Name'] }];
    const { layer } = fixture({ success: false, errors });
    const options = { ...account, fields: { Name: 'Invalid' } };
    const failure = await Effect.runPromise(
      RecordService.use(service => service[method](options)).pipe(Effect.flip, Effect.provide(layer))
    );

    expect(failure).toMatchObject({ _tag: 'RecordRejectedError', errors, message: 'Invalid name' });
  }
);

it('fails when the retrieved record does not match the caller schema', async () => {
  const { layer } = fixture({ Id: accountId, Name: 12 });
  const failure = await Effect.runPromise(
    RecordService.use(service => service.retrieve({ ...account, schema: Account })).pipe(
      Effect.flip,
      Effect.provide(layer)
    )
  );

  expect(failure._tag).toBe('SchemaError');
});

it('fails when a successful create response does not match the save-result schema', async () => {
  const { layer } = fixture({ id: 'not a Salesforce ID', success: true, errors: [] });
  const failure = await Effect.runPromise(
    RecordService.use(service => service.create({ sObject: 'Account', fields: { Name: 'Acme' } })).pipe(
      Effect.flip,
      Effect.provide(layer)
    )
  );

  expect(failure._tag).toBe('SchemaError');
});
