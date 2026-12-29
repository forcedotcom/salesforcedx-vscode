/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { layerNodeHttpOptions } from '@effect/platform-node/NodeHttpClient';
import { Sessions } from '@salesforce/sf-core';
import { SdkUserAgentLayer, ServicesLayer, SfCipherLayer } from '@salesforce/sf-core/node';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';

const proxyEnvConfig = Config.schema(
  Schema.Struct({
    HTTP_PROXY: Schema.optional(Schema.String),
    HTTPS_PROXY: Schema.optional(Schema.String),
    NO_PROXY: Schema.optional(Schema.String),
    http_proxy: Schema.optional(Schema.String),
    https_proxy: Schema.optional(Schema.String),
    no_proxy: Schema.optional(Schema.String)
  })
);

export const makeToolingRuntime = (proxyUrl?: string) => {
  // Read the current environment for each session instead of reusing Effect's cached default.
  const httpClientLayer = Layer.unwrap(
    proxyEnvConfig.pipe(
      Config.map(proxyEnv =>
        layerNodeHttpOptions({
          proxyEnv: proxyUrl ? { ...proxyEnv, http_proxy: proxyUrl, https_proxy: proxyUrl } : proxyEnv
        })
      )
    )
  ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv())));
  return ManagedRuntime.make(
    Sessions.layer.pipe(Layer.provide([httpClientLayer, SdkUserAgentLayer, ServicesLayer, SfCipherLayer]))
  );
};
