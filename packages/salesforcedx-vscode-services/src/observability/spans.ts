/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as vscode from 'vscode';
import {
  type SdkLayerConfig,
  getSdkLayerConfigFromContext,
  getSdkLayerConfigFromPackageJSON,
  isExtensionContext
} from './sdkLayerConfig';
import { NodeSdkLayerFor } from './spansNode';
import { WebSdkLayerFor } from './spansWeb';

/**
 * Factory for per-extension SDK layers.
 * Each extension gets its own tracer with extension.name in resource attributes.
 */
export const SdkLayerFor = (input: SdkLayerConfig | vscode.ExtensionContext) => {
  const config = isExtensionContext(input) ? getSdkLayerConfigFromContext(input) : input;
  // Esbuild removes the other platform's SDK and its dependencies.
  // @effect-diagnostics-next-line effect/processEnv:off
  return process.env.ESBUILD_PLATFORM === 'web' ? WebSdkLayerFor(config) : NodeSdkLayerFor(config);
};

/** Pre-built SDK layer factory for the services extension itself */
export const ServicesSdkLayer = () => {
  const extension = vscode.extensions.getExtension('salesforce.salesforcedx-vscode-services');
  return SdkLayerFor(
    getSdkLayerConfigFromPackageJSON({
      name: 'salesforcedx-vscode-services',
      version: 'unknown',
      ...extension?.packageJSON
    })
  );
};
