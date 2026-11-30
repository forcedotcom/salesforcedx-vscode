/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeCommandExecutor from '@effect/platform-node-shared/NodeCommandExecutor';
import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem';
import { buildAllServicesLayer as buildSharedServicesLayer } from '@salesforce/effect-ext-utils';
import * as Layer from 'effect/Layer';

export const buildAllServicesLayer = (...args: Parameters<typeof buildSharedServicesLayer>) =>
  Layer.merge(buildSharedServicesLayer(...args), NodeCommandExecutor.layer.pipe(Layer.provide(NodeFileSystem.layer)));

// eslint-disable-next-line functional/no-let -- Module-level mutable; set during activation, read by getRuntime
export let AllServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  AllServicesLayer = layer;
};
