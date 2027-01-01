/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { RestErrorEntry } from '@salesforce/effect-schemas/api/restError';
import { SObjectSaveResult } from '@salesforce/effect-schemas/api/sObject';
import {
  RecordRejectedError,
  RecordRequestError,
  RecordService,
  type Fields,
  type RecordById,
  type RecordTarget
} from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { unknownToErrorCause } from './shared.js';

const recordPath = ({
  sObject,
  tooling,
  recordId
}: Pick<RecordTarget, 'sObject' | 'tooling'> & Partial<Pick<RecordById, 'recordId'>>): string => {
  const path = `${tooling === true ? '/tooling' : ''}/sobjects/${encodeURIComponent(sObject)}`;
  return isUndefined(recordId) ? path : `${path}/${encodeURIComponent(recordId)}`;
};

const decodeRequestFailure = Schema.decodeUnknownOption(
  Schema.Struct({
    message: Schema.optional(RestErrorEntry.fields.message),
    errorCode: Schema.optional(RestErrorEntry.fields.errorCode),
    fields: RestErrorEntry.fields.fields,
    data: Schema.optional(Schema.Unknown)
  })
);
const requestError = (cause: unknown) => {
  const failure = Option.getOrUndefined(decodeRequestFailure(cause));
  // jsforce exposes the code at the top level and keeps the original REST error in data.
  const data = Option.getOrUndefined(decodeRequestFailure(failure?.data));
  return new RecordRequestError({
    cause,
    message: failure?.message ?? unknownToErrorCause(cause).message,
    errorCode: failure?.errorCode ?? data?.errorCode,
    fields: failure?.fields ?? data?.fields
  });
};

const decodeRejectedSave = Schema.decodeUnknownOption(
  Schema.Struct({ success: Schema.Literal(false), errors: SObjectSaveResult.fields.errors })
);
const decodeErrorMessage = Schema.decodeUnknownOption(Schema.Struct({ message: RestErrorEntry.fields.message }));
const rejectFailedSave = (body: unknown) => {
  const rejection = decodeRejectedSave(body);
  if (Option.isNone(rejection)) return Effect.succeed(body);
  const { errors } = rejection.value;
  const messages = Arr.getSomes(errors.map(error => decodeErrorMessage(error))).map(({ message }) => message);
  return Effect.fail(
    new RecordRejectedError({ message: messages.join('; ') || 'Salesforce rejected the record', errors })
  );
};

// A jsforce request returns undefined for HTTP 204 when no noContentResponse option is supplied.
const normalizeNoContent = (recordId: RecordById['recordId']) =>
  Effect.flatMap((body: unknown) =>
    Schema.decodeUnknownEffect(Schema.Undefined)(body).pipe(
      Effect.map(() => SObjectSaveResult.make({ id: recordId, success: true, errors: [] }))
    )
  );

const request = (send: () => PromiseLike<unknown>) => Effect.tryPromise({ try: send, catch: requestError });
// Once sent, a write cannot be cancelled. Wait for it to settle before releasing the caller.
const write = (send: () => PromiseLike<unknown>) =>
  request(send).pipe(Effect.uninterruptible, Effect.flatMap(rejectFailedSave));

export const RecordServiceLayer = Layer.succeed(
  RecordService,
  RecordService.of({
    create: Effect.fn('RecordService.create')((options: RecordTarget & { readonly fields: Fields }) =>
      write(() => options.connection.requestPost(recordPath(options), options.fields)).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(SObjectSaveResult))
      )
    ),
    retrieve: Effect.fn('RecordService.retrieve')(
      <S extends Schema.Top>(options: RecordById & { readonly schema: S }) =>
        request(() => options.connection.requestGet(recordPath(options))).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(options.schema))
        )
    ),
    update: Effect.fn('RecordService.update')((options: RecordById & { readonly fields: Fields }) =>
      write(() => options.connection.requestPatch(recordPath(options), options.fields)).pipe(
        normalizeNoContent(options.recordId)
      )
    ),
    destroy: Effect.fn('RecordService.destroy')((options: RecordById) =>
      write(() => options.connection.requestDelete(recordPath(options))).pipe(normalizeNoContent(options.recordId))
    )
  })
);
