/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type ApiVersion } from '@salesforce/effect-schemas/branded';
import { type Session, Sessions } from '@salesforce/sf-core';
import {
  AliasesLayer,
  DpopLayer,
  FileLockLayer,
  JwtRs256Layer,
  SandboxAffiliationsLayer,
  SdkUserAgentLayer,
  ServicesLayer,
  SfCipherLayer,
  SfdxHomeLayer,
  SfProjectLayer
} from '@salesforce/sf-core/node';
import * as Effect from 'effect/Effect';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Scope from 'effect/Scope';
import * as Str from 'effect/String';
import { debuggerConfigLayer } from './debuggerConfig';
import { toolingHttpLayer } from './toolingHttpLayer';

/** Prefix Tooling paths before sf-core applies its default version and authenticates the request. */
export const withToolingApiVersion =
  (apiVersion: ApiVersion) =>
  (session: Session): Session => ({
    ...session,
    apiVersion,
    httpClient: session.httpClient.pipe(
      HttpClient.mapRequest(request =>
        Str.startsWith(request.url, '/tooling/')
          ? HttpClientRequest.prependUrl(`/services/data/v${apiVersion}`)(request)
          : request
      )
    )
  });

export const toolingSessionsLayer = (proxyUrl?: string) =>
  Sessions.layer.pipe(
    Layer.provide([
      toolingHttpLayer(proxyUrl),
      SdkUserAgentLayer,
      ServicesLayer,
      SfCipherLayer,
      SfdxHomeLayer,
      FileLockLayer.pipe(Layer.provide(ServicesLayer)),
      JwtRs256Layer,
      DpopLayer
    ])
  );

export const makeToolingRuntime = (projectPath: string, proxyUrl?: string) =>
  ManagedRuntime.make(
    Layer.mergeAll(
      toolingSessionsLayer(proxyUrl),
      debuggerConfigLayer(projectPath),
      AliasesLayer,
      SandboxAffiliationsLayer,
      SfProjectLayer,
      ServicesLayer,
      SfCipherLayer,
      SfdxHomeLayer,
      Layer.effect(Scope.Scope, Effect.scope)
    )
  );
