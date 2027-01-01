/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { Model, OpenCode, Provider } from '@opencode/client/effect';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';

type Client = Effect.Success<ReturnType<typeof OpenCode.make>>;
type Request = Parameters<Client['experimental']['generate']['decisions']>[0];
type Result = Effect.Success<ReturnType<Client['experimental']['generate']['decisions']>>;

/** Returns a Promise so callers do not depend on the client's Effect API. */
export const decisions = (
  input: Omit<Request, 'model'>,
  options: {
    readonly baseUrl: string;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly fetch?: typeof globalThis.fetch;
  }
): Promise<Result> =>
  Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;
    const client = yield* OpenCode.make({ baseUrl: options.baseUrl }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        httpClient.pipe(HttpClient.mapRequest(HttpClientRequest.setHeaders(options.headers ?? {})))
      )
    );
    const request = (id: string) =>
      client.experimental.generate.decisions({
        ...input,
        model: { providerID: Provider.ID.make('opencode'), id: Model.ID.make(id) }
      });
    return yield* request('jev-1.13-free').pipe(
      Effect.catchTags({
        ProviderRequestError: error =>
          (error.status !== undefined && [404, 410, 429, 503].includes(error.status)) || error.reason === 'rate_limit'
            ? request('jev-1.14')
            : Effect.fail(error),
        ModelNotFoundError: () => request('jev-1.14')
      })
    );
  }).pipe(
    // Promise entry point owns this client layer and its scope.
    // @effect-diagnostics-next-line strictEffectProvide:off
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, options.fetch ?? globalThis.fetch),
    Effect.scoped,
    effect => Effect.runPromise(effect, { signal: options.signal })
  );
