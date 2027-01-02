/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import { RestErrorEntry } from '@salesforce/effect-schemas/api/restError';
import { SObjectSaveResult } from '@salesforce/effect-schemas/api/sObject';
import type { SalesforceId } from '@salesforce/effect-schemas/branded';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

export type Fields = Readonly<Record<string, unknown>>;
export type RecordTarget = {
  readonly connection: Connection;
  readonly sObject: string;
  readonly tooling?: boolean;
};
export type RecordById = RecordTarget & {
  readonly recordId: SalesforceId;
};

export class RecordRequestError extends Schema.TaggedError<RecordRequestError>()('RecordRequestError', {
  message: Schema.String,
  cause: Schema.Unknown,
  errorCode: Schema.optional(RestErrorEntry.fields.errorCode),
  fields: RestErrorEntry.fields.fields
}) {}

export class RecordRejectedError extends Schema.TaggedError<RecordRejectedError>()('RecordRejectedError', {
  message: Schema.String,
  errors: SObjectSaveResult.fields.errors
}) {}

export type RecordError = RecordRequestError | RecordRejectedError | Schema.SchemaError;

/** Single-record CRUD against the caller's Salesforce connection. */
export class RecordService extends Context.Service<
  RecordService,
  {
    readonly create: (
      options: RecordTarget & { readonly fields: Fields }
    ) => Effect.Effect<SObjectSaveResult, RecordError>;
    readonly retrieve: <S extends Schema.Top>(
      options: RecordById & { readonly schema: S }
    ) => Effect.Effect<S['Type'], RecordError, S['DecodingServices']>;
    readonly update: (
      options: RecordById & { readonly fields: Fields }
    ) => Effect.Effect<SObjectSaveResult, RecordError>;
    readonly destroy: (options: RecordById) => Effect.Effect<SObjectSaveResult, RecordError>;
  }
>()('@salesforce/vscode-services/v2/RecordService') {}
