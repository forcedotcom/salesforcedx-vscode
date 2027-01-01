/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Dispatcher, layerUndiciNoDispatcher } from '@effect/platform-node/NodeHttpClient';
import { EnvHttpProxyAgent } from '@effect/platform-node/Undici';
import { ApiVersion } from '@salesforce/effect-schemas/branded';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import { CometdClient, NewEventsOnly, type Session, Sessions } from '@salesforce/sf-core';
import { SdkUserAgentLayer, ServicesLayer, SfCipherLayer } from '@salesforce/sf-core/node';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import { type RequestConfig } from '../requestService/requestService';
import { decodeDebuggerEnvelope, type DebuggerMessage } from './debuggerEvent';

const channels = ['/systemTopic/ApexDebuggerSystemEvent', '/systemTopic/ApexDebuggerEvent'] as const;
type DebuggerChannel = (typeof channels)[number];

type StreamingHandlers = {
  connected: (channel: DebuggerChannel) => void;
  disconnected: (channel: DebuggerChannel) => void;
  error: (reason: string) => void;
  acceptsMessage: (message: DebuggerMessage) => boolean;
  message: (message: DebuggerMessage) => void;
};

const sessionLayer = ({ proxyUrl, proxyAuthorization, proxyStrictSSL }: RequestConfig) => {
  const dispatcher = Effect.acquireRelease(
    Effect.try(
      () =>
        new EnvHttpProxyAgent(
          proxyUrl
            ? {
                httpProxy: proxyUrl,
                httpsProxy: proxyUrl,
                noProxy: '',
                token: proxyAuthorization,
                proxyTls: { rejectUnauthorized: proxyStrictSSL }
              }
            : undefined
        )
    ),
    agent => Effect.promise(() => agent.destroy())
  );
  return Sessions.layer.pipe(
    Layer.provide([
      layerUndiciNoDispatcher.pipe(Layer.provide(Layer.effect(Dispatcher, dispatcher))),
      SdkUserAgentLayer,
      ServicesLayer,
      SfCipherLayer
    ])
  );
};

const streamDebuggerEvents = Effect.fn('streamDebuggerEvents')(function* (
  session: Session,
  handlers: StreamingHandlers,
  ready: Deferred.Deferred<boolean>
) {
  const cometd = yield* CometdClient;
  // The debugger's system topics use 41.0 independently of the Tooling API version.
  const connection = yield* cometd.connectionFromSession({ ...session, apiVersion: ApiVersion.make('41.0') });
  const streams = yield* Effect.forEach(channels, channel =>
    connection.subscribe({ channel, replay: NewEventsOnly }).pipe(
      Effect.tap(() => Effect.addFinalizer(() => Effect.sync(() => handlers.disconnected(channel)))),
      Effect.tap(() => Effect.sync(() => handlers.connected(channel)))
    )
  );
  yield* Deferred.succeed(ready, true);

  // sf-core preserves the buffered streams and resumes each channel from its last received ID.
  // Track processed IDs independently: a replayed message must not reach the adapter twice.
  const processed = new Map<string, number>();
  yield* Stream.mergeAll(streams, { concurrency: 'unbounded' }).pipe(
    Stream.filterMap(decodeDebuggerEnvelope),
    Stream.runForEachWhile(({ channel, data }) =>
      Effect.sync(() => {
        const { replayId } = data.event;
        if (replayId <= (processed.get(channel) ?? -1) || !handlers.acceptsMessage(data)) {
          return true;
        }
        handlers.message(data);
        processed.set(channel, replayId);
        return data.sobject.Type !== 'SessionTerminated';
      })
    )
  );
});

export class StreamingService {
  private connection?: Fiber.Fiber<void, never>;
  private closed = false;

  public async subscribe(requestConfig: RequestConfig, handlers: StreamingHandlers): Promise<boolean> {
    if (this.closed) {
      return false;
    }
    const ready = Deferred.makeUnsafe<boolean>();
    const connection = Effect.gen(function* () {
      const { instanceUrl: url, accessToken } = requestConfig;
      if (!url || !accessToken) return yield* Effect.fail('Missing debugger org URL or access token');
      const instanceUrl = yield* Effect.try({ try: () => new URL(url), catch: getErrorMessage });
      const context = yield* Layer.build(CometdClient.layer.pipe(Layer.provideMerge(sessionLayer(requestConfig))));
      yield* Sessions.use(sessions =>
        sessions.sessionFromAccessToken({
          instanceUrl,
          accessToken
        })
      ).pipe(
        Effect.flatMap(session => streamDebuggerEvents(session, handlers, ready)),
        Effect.provideContext(context)
      );
    }).pipe(
      Effect.scoped,
      Effect.catch(error => Effect.sync(() => handlers.error(getErrorMessage(error)))),
      Effect.ensuring(Deferred.succeed(ready, false)),
      Effect.runFork
    );
    this.connection = connection;
    const subscribed = await Deferred.await(ready).pipe(Effect.runPromise);
    return subscribed && !this.closed;
  }

  public async disconnect(): Promise<void> {
    this.closed = true;
    const connection = this.connection;
    if (connection) {
      await connection.pipe(Fiber.interrupt, Effect.runPromise);
    }
  }
}
