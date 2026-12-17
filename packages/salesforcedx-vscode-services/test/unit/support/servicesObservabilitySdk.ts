/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
// Test shim for the package.json "imports" conditional (#services-observability-sdk).
// Production resolvers pick spansNode.ts vs spansWeb.ts from the "browser" condition;
// vitest aliases this shim instead so tests can stub ESBUILD_PLATFORM per test and
// still exercise the platform implementation selected at call time.
import {
  makeSdkLayer as makeNodeSdkLayer,
  sdkConfigurationFor as nodeSdkConfigurationFor
} from '../../../src/observability/spansNode.js';
import {
  makeSdkLayer as makeWebSdkLayer,
  sdkConfigurationFor as webSdkConfigurationFor
} from '../../../src/observability/spansWeb.js';

export const makeSdkLayer: typeof makeNodeSdkLayer = input =>
  // @effect-diagnostics-next-line processEnv:off
  process.env.ESBUILD_PLATFORM === 'web' ? makeWebSdkLayer(input) : makeNodeSdkLayer(input);

export const sdkConfigurationFor: typeof nodeSdkConfigurationFor = input =>
  // @effect-diagnostics-next-line processEnv:off
  process.env.ESBUILD_PLATFORM === 'web' ? webSdkConfigurationFor(input) : nodeSdkConfigurationFor(input);
