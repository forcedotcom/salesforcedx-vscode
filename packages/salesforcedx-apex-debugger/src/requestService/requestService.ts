/*
 * Copyright (c) 2026, salesforce.com, inc.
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

// Right now have GET and POST (out of Query, GET, POST, PATCH, DELETE),
// add any new ones needed as they are encountered. Note: when adding those
// it'll be the responsibility of whomever added them to verify or change
// anything in the arguments for the call to deal with them.
export enum RestHttpMethodEnum {
  Get = 'GET',
  Post = 'POST'
}

export class RequestService {
  private _instanceUrl!: string;
  private _accessToken!: string;
  private _proxyUrl!: string;
  private _proxyStrictSSL = false;
  private _proxyAuthorization!: string;
  private _connectionTimeoutMs: number = DEFAULT_CONNECTION_TIMEOUT_MS;

  public getEnvVars(): NodeJS.ProcessEnv {
    const envVars = { ...process.env };
    const proxyUrl = this.proxyUrl;
    if (proxyUrl) {
      envVars[ENV_HTTP_PROXY] = proxyUrl;
      envVars[ENV_HTTPS_PROXY] = proxyUrl;
    }
    const instanceUrl = this.instanceUrl;
    if (instanceUrl) {
      envVars[ENV_SF_ORG_INSTANCE_URL] = instanceUrl;
    }
    const sid = this.accessToken;
    if (sid) {
      envVars[ENV_SF_TARGET_ORG] = sid;
    }
    return envVars;
  }

  public get instanceUrl(): string {
    return this._instanceUrl;
  }

  public set instanceUrl(instanceUrl: string) {
    this._instanceUrl = instanceUrl;
  }

  public get accessToken(): string {
    return this._accessToken;
  }

  public set accessToken(accessToken: string) {
    this._accessToken = accessToken;
  }

  public get proxyUrl(): string {
    return this._proxyUrl;
  }

  public set proxyUrl(proxyUrl: string) {
    this._proxyUrl = proxyUrl;
  }

  public get proxyStrictSSL(): boolean {
    return this._proxyStrictSSL;
  }

  public set proxyStrictSSL(proxyStrictSSL: boolean) {
    this._proxyStrictSSL = proxyStrictSSL;
  }

  public get proxyAuthorization(): string {
    return this._proxyAuthorization;
  }

  public set proxyAuthorization(proxyAuthorization: string) {
    this._proxyAuthorization = proxyAuthorization;
  }

  public get connectionTimeoutMs(): number {
    return this._connectionTimeoutMs || DEFAULT_CONNECTION_TIMEOUT_MS;
  }

  public set connectionTimeoutMs(connectionTimeoutMs: number) {
    this._connectionTimeoutMs = connectionTimeoutMs;
  }

  // Execute defaults to POST
  public execute(
    command: BaseCommand,
    restHttpMethodEnum: RestHttpMethodEnum = RestHttpMethodEnum.Post
  ): Promise<string> {
    const urlElements = [this.instanceUrl, command.getCommandUrl()];
    const queryString = command.getQueryString();
    const requestUrl = !queryString ? urlElements.join('/') : urlElements.join('/').concat('?', queryString);
    const requestBody = command.getRequest();
    const contentType = 'application/json;charset=utf-8';
    const request = HttpClientRequest.make(restHttpMethodEnum)(requestUrl, {
      headers: {
        'Content-Type': contentType,
        Accept: 'application/json',
        Authorization: `OAuth ${this.accessToken}`,
        'Sforce-Call-Options': `client=${CLIENT_ID}`
      },
      body: requestBody ? HttpBody.text(requestBody, contentType) : undefined
    });

    const proxyUrl = this.proxyUrl;
    const proxyAuthorization = this.proxyAuthorization || undefined;
    const tls = { rejectUnauthorized: this.proxyStrictSSL };
    return Effect.gen(function* () {
      const dispatcher = yield* proxyUrl
        ? Effect.acquireRelease(
            Effect.try({
              try: () =>
                new Undici.ProxyAgent({ uri: proxyUrl, token: proxyAuthorization, proxyTls: tls, requestTls: tls }),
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
      Effect.timeout(Duration.millis(this.connectionTimeoutMs)),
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
  }
}
