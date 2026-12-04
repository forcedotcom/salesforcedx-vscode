/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import { buildAllServicesLayer as buildSharedServicesLayer } from '@salesforce/effect-ext-utils';
import * as Layer from 'effect/Layer';

export const buildAllServicesLayer = (...args: Parameters<typeof buildSharedServicesLayer>) =>
  Layer.merge(
    buildSharedServicesLayer(...args),
    NodeChildProcessSpawner.layer.pipe(Layer.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)))
  );

// eslint-disable-next-line functional/no-let -- Module-level mutable; set during activation, read by getRuntime
export let AllServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  AllServicesLayer = layer;
};
