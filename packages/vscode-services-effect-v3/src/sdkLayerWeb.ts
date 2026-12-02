/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { makeLegacySdkLayerFor as makeNodeSdkLayerFor } from './sdkLayer.js';
import * as WebSdk from '@effect/opentelemetry/WebSdk';

export { Resource } from '@effect/opentelemetry/Resource';
export type { SdkConfiguration } from './sdkLayer.js';

/** Browser entry never imports NodeSdk or its async_hooks dependency. */
export const makeLegacySdkLayerFor: typeof makeNodeSdkLayerFor = host => input => {
  const config = 'extension' in input ? host.getSdkLayerConfigFromContext(input) : input;
  return WebSdk.layer(() => host.getSdkConfiguration(config));
};
