/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Path from '@effect/platform/Path';
import * as NodePath from '@effect/platform-node-shared/NodePath';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';

/** Synchronous path operations for existing string-path APIs, retaining host-platform semantics. */
export const path = NodePath.layer.pipe(Layer.build, Effect.scoped, Effect.map(Context.get(Path.Path)), Effect.runSync);

/** POSIX paths used by URI-based language-server indexes, including on Windows. */
export const posixPath = NodePath.layerPosix.pipe(
  Layer.build,
  Effect.scoped,
  Effect.map(Context.get(Path.Path)),
  Effect.runSync
);
