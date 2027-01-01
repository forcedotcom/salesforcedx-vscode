/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeHttpClient from '@effect/platform-node/NodeHttpClient';
import * as Undici from '@effect/platform-node/Undici';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as HttpBody from 'effect/http/HttpBody';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as Match from 'effect/Match';
import * as Schema from 'effect/Schema';
import {
  CLIENT_ID,
  DEFAULT_CONNECTION_TIMEOUT_MS,
  ENV_HTTPS_PROXY,
  ENV_HTTP_PROXY,
  ENV_SF_TARGET_ORG,
  ENV_SF_ORG_INSTANCE_URL
} from '../constants';
import { type BaseCommand } from './baseCommand';

class ProxyAgentError extends Schema.TaggedError<ProxyAgentError>()('ProxyAgentError', {
  message: Schema.String,
  cause: Schema.Unknown
}) {}

class HttpResponseError extends Schema.TaggedError<HttpResponseError>()('HttpResponseError', {
  message: Schema.String,
  body: Schema.String
}) {}

export type RequestConfig = {
  instanceUrl?: string;
  accessToken?: string;
  proxyUrl?: string;
  proxyStrictSSL?: boolean;
  proxyAuthorization?: string;
  connectionTimeoutMs?: number;
};

export const createRequestConfig = (): RequestConfig => ({
  proxyStrictSSL: false,
  connectionTimeoutMs: DEFAULT_CONNECTION_TIMEOUT_MS
});

export const getRequestEnvVars = ({
  proxyUrl,
  instanceUrl,
  accessToken
}: Readonly<RequestConfig>): NodeJS.ProcessEnv => {
  const envVars = { ...process.env };
  if (proxyUrl) {
    envVars[ENV_HTTP_PROXY] = proxyUrl;
    envVars[ENV_HTTPS_PROXY] = proxyUrl;
  }
  if (instanceUrl) {
    envVars[ENV_SF_ORG_INSTANCE_URL] = instanceUrl;
  }
  if (accessToken) {
    envVars[ENV_SF_TARGET_ORG] = accessToken;
  }
  return envVars;
};

export const executeRequest =
  (config: Readonly<RequestConfig>) =>
  (command: BaseCommand, method: 'GET' | 'POST' = 'POST'): Promise<string> => {
    const urlElements = [config.instanceUrl, command.getCommandUrl()];
    const queryString = command.getQueryString();
    const requestUrl = !queryString ? urlElements.join('/') : urlElements.join('/').concat('?', queryString);
    const requestBody = command.getRequest();
    const contentType = 'application/json;charset=utf-8';
    const request = HttpClientRequest.make(method)(requestUrl, {
      headers: {
        'Content-Type': contentType,
        Accept: 'application/json',
        Authorization: `OAuth ${config.accessToken}`,
        'Sforce-Call-Options': `client=${CLIENT_ID}`
      },
      body: requestBody ? HttpBody.text(requestBody, contentType) : undefined
    });

    const { proxyUrl, proxyAuthorization, proxyStrictSSL, connectionTimeoutMs } = config;
    const tls = { rejectUnauthorized: proxyStrictSSL };
    const timeout = connectionTimeoutMs
      ? Duration.millis(connectionTimeoutMs)
      : Duration.millis(DEFAULT_CONNECTION_TIMEOUT_MS);
    return Effect.gen(function* () {
      const dispatcher = yield* proxyUrl
        ? Effect.acquireRelease(
            Effect.try({
              try: () =>
                new Undici.ProxyAgent({
                  uri: proxyUrl,
                  ...(proxyAuthorization ? { token: proxyAuthorization } : {}),
                  proxyTls: tls,
                  requestTls: tls
                }),
              catch: cause => new ProxyAgentError({ message: 'Failed to create proxy agent', cause })
            }),
            agent => Effect.promise(() => agent.destroy())
          )
        : NodeHttpClient.makeDispatcher;
      const client = yield* NodeHttpClient.makeUndici.pipe(
        Effect.provideService(
          NodeHttpClient.Dispatcher,
          dispatcher.compose(Undici.interceptors.decompress({ skipErrorResponses: false }))
        )
      );
      const response = yield* client.pipe(HttpClient.followRedirects(5), HttpClient.withScope).execute(request);
      const body = yield* response.text;
      return response.status >= 200 && response.status < 300
        ? body
        : yield* new HttpResponseError({ message: `HTTP request failed with status ${response.status}`, body });
    }).pipe(
      Effect.scoped,
      Effect.timeout(timeout),
      Effect.mapError(error =>
        Match.value(error).pipe(
          Match.tags({
            ProxyAgentError: ({ cause }) => String(cause),
            HttpResponseError: ({ body }) => body
          }),
          Match.orElse(({ cause, message }) => (cause instanceof Error ? `${message}: ${cause.message}` : message))
        )
      ),
      Effect.runPromise
    );
  };
