/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { test } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as Runtime from 'effect/Runtime';

/** Playwright steps run with their enclosing test's runtime and resource scope. */
export const testStep = Effect.fn('test.step')(function* <A, E, R>(title: string, program: Effect.Effect<A, E, R>) {
  const runtime = yield* Effect.runtime<R>();
  return yield* Effect.promise(() => test.step(title, () => Runtime.runPromise(runtime)(program)));
});
