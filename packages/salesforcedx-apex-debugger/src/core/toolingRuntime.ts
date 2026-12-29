/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { layerNodeHttpOptions } from '@effect/platform-node/NodeHttpClient';
import { Sessions } from '@salesforce/sf-core';
import { SdkUserAgentLayer, ServicesLayer, SfCipherLayer } from '@salesforce/sf-core/node';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';

export const makeToolingRuntime = (proxyUrl?: string) => {
  const proxyEnv = proxyUrl ? { ...process.env, http_proxy: proxyUrl, https_proxy: proxyUrl } : process.env;
  return ManagedRuntime.make(
    Sessions.layer.pipe(
      Layer.provide([layerNodeHttpOptions({ proxyEnv }), SdkUserAgentLayer, ServicesLayer, SfCipherLayer])
    )
  );
};
