/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { testStep } from '../playwright/utils/testStep';
import { runTest } from '../runTest';

vi.mock('@playwright/test', () => ({
  test: { step: (_title: string, body: () => Promise<unknown>) => body() }
}));

describe('Effect test callback adapters', () => {
  it('preserves the enclosing Effect services across a Playwright step', () => {
    class TestValue extends Context.Service<TestValue, { readonly value: string }>()(
      'salesforcedx-vscode-lightning/test/unit/testRuntime.test/TestValue'
    ) {}
    return runTest(
      testStep('read test service', TestValue).pipe(
        Effect.provideService(TestValue, { value: 'from enclosing test' }),
        Effect.tap(value => Effect.sync(() => expect(value.value).toBe('from enclosing test')))
      )
    );
  });

  it('releases test resources when an assertion inside a Playwright step fails', () => {
    const release = vi.fn();
    return expect(
      runTest(
        testStep(
          'failing assertion',
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() => Effect.sync(release));
            yield* Effect.sync(() => expect('actual').toBe('expected'));
          })
        )
      )
    )
      .rejects.toThrow('expected')
      .then(() => expect(release).toHaveBeenCalledOnce());
  });
});
