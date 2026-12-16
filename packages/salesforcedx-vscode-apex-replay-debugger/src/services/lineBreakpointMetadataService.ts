/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  code2ProtocolConverter,
  getApexLanguageServerExports,
  getMessageFromError
} from '@salesforce/effect-ext-utils';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { nls } from '../messages';

export type LineBreakpointInfo = { readonly uri: string; readonly typeref: string; readonly lines: number[] };
type ApexLanguageServerApi = {
  readonly client: { getLineBreakpointInfo(uri: string): Promise<readonly LineBreakpointInfo[]> };
};
class ApexLanguageServerBreakpointInfoError extends Schema.TaggedError<ApexLanguageServerBreakpointInfoError>()(
  'ApexLanguageServerBreakpointInfoError',
  { message: Schema.String }
) {}

const NO_DOCUMENT_STATE_ERROR = 'No document state is available';

const formatBreakpointMetadataError = (uri: URI, error: ApexLanguageServerBreakpointInfoError) =>
  error.message.includes(NO_DOCUMENT_STATE_ERROR)
    ? new ApexLanguageServerBreakpointInfoError({
        message: nls.localize('apex_language_server_breakpoint_metadata_unavailable', Utils.basename(uri))
      })
    : error;

const ApexLanguageServerApiSchema = Schema.Struct({
  client: Schema.declare<ApexLanguageServerApi['client']>(
    (value): value is ApexLanguageServerApi['client'] =>
      typeof value === 'object' &&
      value !== null &&
      'getLineBreakpointInfo' in value &&
      typeof value.getLineBreakpointInfo === 'function',
    { identifier: 'ApexLanguageServerBreakpointClient' }
  )
});
const getLineBreakpointInfo = Effect.fn('ApexReplayDebugger.getLineBreakpointInfo')(function* (uri: URI) {
  const api = yield* getApexLanguageServerExports(ApexLanguageServerApiSchema);
  // Activate the language server before opening the document. If the document is opened first,
  // the server's client misses its didOpen notification and never creates the state queried below.
  yield* Effect.promise(() => workspace.openTextDocument(uri));
  return yield* Effect.tryPromise({
    // The language server keys documents by the exact URI spelling its client sent in didOpen
    // (`uri.toString()`, i.e. `c%3A` on Windows). Query with that spelling; the colon form
    // (`c:`) only matches the debug adapter and misses every document on Windows.
    try: () => api.client.getLineBreakpointInfo(uri.toString()),
    catch: error => new ApexLanguageServerBreakpointInfoError({ message: getMessageFromError(error) })
  }).pipe(
    Effect.retry({
      schedule: Schedule.spaced(Duration.millis(100)),
      times: 30,
      while: error => error.message.includes(NO_DOCUMENT_STATE_ERROR)
    }),
    Effect.mapError(error => formatBreakpointMetadataError(uri, error)),
    // The debug adapter keys breakpoints by the protocol-normalized spelling (DebugSession.path2uri,
    // `c:` on Windows), so translate the LS spelling back before handing the mapping to the adapter.
    Effect.map(metadata =>
      metadata.map(info => ({ ...info, uri: code2ProtocolConverter(URI.parse(info.uri)), lines: [...info.lines] }))
    )
  );
});
export class LineBreakpointMetadataService extends Context.Service<
  LineBreakpointMetadataService,
  {
    readonly ensure: (
      uris: readonly URI[]
    ) => Effect.Effect<readonly LineBreakpointInfo[], Effect.Error<ReturnType<typeof getLineBreakpointInfo>>>;
    readonly refresh: (
      uri: URI
    ) => Effect.Effect<readonly LineBreakpointInfo[], Effect.Error<ReturnType<typeof getLineBreakpointInfo>>>;
  }
>()('ApexReplayDebugger/LineBreakpointMetadataService') {
  public static readonly layer = Layer.effect(
    LineBreakpointMetadataService,
    Effect.gen(function* () {
      const cache = new Map<string, ReturnType<typeof getLineBreakpointInfo>>();
      const load = (uri: URI, refresh: boolean) =>
        Effect.gen(function* () {
          const key = uri.toString();
          const existing = cache.get(key);
          if (!refresh && existing) return yield* existing;
          const pending = yield* Effect.cached(
            getLineBreakpointInfo(uri).pipe(Effect.tapError(() => Effect.sync(() => cache.delete(key))))
          );
          cache.set(key, pending);
          return yield* pending;
        });
      return {
        ensure: (uris: readonly URI[]) =>
          Effect.forEach(uris, uri => load(uri, false), { concurrency: 'unbounded' }).pipe(
            Effect.map(values => values.flat())
          ),
        refresh: (uri: URI) => load(uri, true)
      };
    })
  );
}
