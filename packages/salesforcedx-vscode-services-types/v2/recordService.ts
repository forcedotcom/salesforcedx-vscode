/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ConnectionError } from './connectionService.js';
import type { OrgId } from './defaultOrgInfo.js';
import type { InactiveOrgOperationError } from './errors.js';
import { RestErrorEntry } from '@salesforce/effect-schemas/api/restError';
import { SObjectSaveResult } from '@salesforce/effect-schemas/api/sObject';
import type { SalesforceId } from '@salesforce/effect-schemas/branded';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

export type Fields = Readonly<Record<string, unknown>>;
/** When provided, orgId must match the workspace default org. */
export type RecordTarget<Org extends OrgId | undefined = undefined> = {
  readonly sObject: string;
  readonly tooling?: boolean;
  readonly orgId?: Org;
};
export type RecordById<Org extends OrgId | undefined = undefined> = RecordTarget<Org> & {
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

export type RecordError<Org extends OrgId | undefined = undefined> =
  | ConnectionError
  | RecordRequestError
  | RecordRejectedError
  | Schema.SchemaError
  | (Org extends OrgId ? InactiveOrgOperationError : never);

/** Single-record CRUD against the workspace default org. */
export class RecordService extends Context.Service<
  RecordService,
  {
    readonly create: <Org extends OrgId | undefined = undefined>(
      options: RecordTarget<Org> & { readonly fields: Fields }
    ) => Effect.Effect<SObjectSaveResult, RecordError<Org>>;
    readonly retrieve: <S extends Schema.Top, Org extends OrgId | undefined = undefined>(
      options: RecordById<Org> & { readonly schema: S }
    ) => Effect.Effect<S['Type'], RecordError<Org>, S['DecodingServices']>;
    readonly update: <Org extends OrgId | undefined = undefined>(
      options: RecordById<Org> & { readonly fields: Fields }
    ) => Effect.Effect<SObjectSaveResult, RecordError<Org>>;
    readonly destroy: <Org extends OrgId | undefined = undefined>(
      options: RecordById<Org>
    ) => Effect.Effect<SObjectSaveResult, RecordError<Org>>;
  }
>()('@salesforce/vscode-services/v2/RecordService') {}
