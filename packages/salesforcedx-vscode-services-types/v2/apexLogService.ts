/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ConnectionError } from './connectionService.js';
import type { QueryPageError } from './queryService.js';
import {
  type ApexLogBodyFetchError,
  type ListLogsOptions as ApexListLogsOptions,
  type StreamLogsOptions,
  type LogStreamEvent
} from '@salesforce/apex-node/effect';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import { optionalToolingField } from './toolingFields.js';

/** Wire IDs remain strings, as in the existing ApexLog API decoder. */
export const ApexLogListItem = Schema.Struct({
  Id: Schema.String,
  Application: optionalToolingField(Schema.String),
  DurationMilliseconds: optionalToolingField(Schema.Number),
  LogLength: Schema.Number,
  LogUserId: optionalToolingField(Schema.String),
  LogUser: optionalToolingField(Schema.Struct({ Name: optionalToolingField(Schema.String) })),
  Operation: optionalToolingField(Schema.String),
  StartTime: Schema.String,
  Status: Schema.String
});
export type ApexLogListItem = typeof ApexLogListItem.Type;

export type ListLogsOptions = Omit<ApexListLogsOptions, 'limit'> & {
  /** Omit the SOQL row limit and consume all query pages. */
  readonly noLimit?: boolean;
};
/** Streaming preserves apex-node's decoded wire records; listLogs keeps legacy null normalization. */
export type ApexLogStreamEvent =
  | Exclude<LogStreamEvent, { readonly _tag: 'QueryError' }>
  | {
      readonly _tag: 'QueryError';
      readonly error: ConnectionError | QueryPageError | Schema.SchemaError;
    };
export class ApexLogService extends Context.Service<
  ApexLogService,
  {
    readonly listLogs: (
      limit?: number,
      options?: ListLogsOptions
    ) => Effect.Effect<readonly ApexLogListItem[], ConnectionError | QueryPageError | Schema.SchemaError>;
    readonly getLogBody: (logId: string) => Effect.Effect<string, ConnectionError | ApexLogBodyFetchError>;
    readonly streamLogs: <R, Output>(
      options: StreamLogsOptions<R, Output>
    ) => Stream.Stream<ApexLogStreamEvent, never, R>;
  }
>()('@salesforce/vscode-services/v2/ApexLogService') {}
