/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeServices from '@effect/platform-node/NodeServices';
import type * as FileSystem from 'effect/FileSystem';
import type * as Path from 'effect/Path';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';

/** Promise adapter at the Playwright/Vitest callback boundary; each callback owns its scope. */
export const runTest = <A, E>(
  program: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>
): Promise<A> =>
  Layer.build(NodeServices.layer).pipe(
    Effect.flatMap(context => program.pipe(Effect.provide(context))),
    Effect.scoped,
    Effect.runPromise
  );
