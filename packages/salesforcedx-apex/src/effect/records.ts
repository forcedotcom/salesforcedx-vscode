/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { makeQueryPageRequest } from './queryPageRequest.js';
import {
  ApexOperationError,
  ApexQueryRequestError,
  ApexResponseDecodeError,
  ApexToolingMutationError
} from './schema/errors.js';
import { RecordSaveResultSchema } from './schema/wire/records.js';

/** Streams decoded records for either REST or Tooling queries, following each continuation URL. */
const queryRecordPages = <A>({
  connection,
  operation,
  soql,
  record,
  tooling = false
}: {
  connection: Connection;
  operation: string;
  soql: string;
  record: Schema.ConstraintDecoder<A, never>;
  tooling?: boolean;
}) => {
  const requestPage = makeQueryPageRequest(connection, { soql, tooling }, record);
  return Stream.paginate(undefined, (nextRecordsUrl: string | undefined) =>
    requestPage(nextRecordsUrl).pipe(
      Effect.catchTag('UnknownError', ({ cause }) =>
        Effect.fail(new ApexQueryRequestError({ operation, message: getErrorMessage(cause), cause }))
      ),
      Effect.map(page => [page.records, page.done ? Option.none() : Option.some(page.nextRecordsUrl)] as const)
    )
  );
};

/** Runs a record write and validates its SaveResult with the expected record ID schema. */
const requestSaveResult = <A, R>(
  operation: string,
  idSchema: Schema.Decoder<A, R>,
  request: () => PromiseLike<unknown>
) =>
  Effect.tryPromise({
    try: () => Promise.resolve(request()),
    catch: cause =>
      new ApexOperationError({ operation, message: getErrorMessage(cause), cause: getErrorMessage(cause) })
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(RecordSaveResultSchema(idSchema))),
    Effect.catchTag('SchemaError', cause =>
      Effect.fail(
        new ApexResponseDecodeError({ operation, message: 'Invalid Tooling mutation response', cause: cause.message })
      )
    ),
    Effect.flatMap(result =>
      result.success
        ? Effect.succeed(result)
        : Effect.fail(
            new ApexToolingMutationError({
              operation,
              message: `Tooling ${operation} returned errors: ${result.errors.map(getErrorMessage).join('; ')}`
            })
          )
    )
  );

export const queryRecords = Effect.fn('Apex.queryRecords')(function* <A>({
  connection,
  operation,
  soql,
  record,
  tooling = false
}: {
  connection: Connection;
  operation: string;
  soql: string;
  record: Schema.ConstraintDecoder<A, never>;
  tooling?: boolean;
}) {
  return yield* queryRecordPages({
    connection,
    operation,
    soql,
    record,
    tooling
  }).pipe(
    Stream.catchTags({
      ApexQueryRequestError: error =>
        Stream.fail(new ApexOperationError({ operation, message: error.message, cause: getErrorMessage(error.cause) })),
      SchemaError: error =>
        Stream.fail(new ApexResponseDecodeError({ operation, message: 'Invalid query response', cause: error.message }))
    }),
    Stream.runCollect
  );
});

export const createRecord = Effect.fn('Apex.createRecord')(function* <A, R, F extends object>({
  connection,
  operation,
  type,
  fields,
  idSchema
}: {
  connection: Connection;
  operation: string;
  type: string;
  fields: F;
  idSchema: Schema.Decoder<A, R>;
}) {
  return yield* requestSaveResult(operation, idSchema, () => connection.tooling.create(type, { ...fields }));
});

export const updateRecord = Effect.fn('Apex.updateRecord')(function* <A extends string, R, F extends object>({
  connection,
  operation,
  type,
  recordId,
  fields,
  idSchema
}: {
  connection: Connection;
  operation: string;
  type: string;
  recordId: A;
  fields: F;
  idSchema: Schema.Decoder<A, R>;
}) {
  return yield* requestSaveResult(operation, idSchema, () =>
    connection.tooling.update(type, { ...fields, Id: recordId })
  );
});

export const deleteRecord = Effect.fn('Apex.deleteRecord')(function* <A extends string, R>({
  connection,
  operation,
  type,
  recordId,
  idSchema
}: {
  connection: Connection;
  operation: string;
  type: string;
  recordId: A;
  idSchema: Schema.Decoder<A, R>;
}) {
  return yield* requestSaveResult(operation, idSchema, () => connection.tooling.delete(type, recordId));
});
