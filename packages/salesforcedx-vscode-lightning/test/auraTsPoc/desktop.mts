/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
// eslint-disable-next-line import/no-extraneous-dependencies -- Repository-root desktop-test dependency for standalone fixture launcher.
import { runTests } from '@vscode/test-electron';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import { tmpdir } from 'node:os';

const root = new URL('./generated/', import.meta.url).pathname;
await Effect.runPromise(
  Effect.gen(function* () {
    const executable = yield* Config.string('AURA_POC_VSCODE_EXECUTABLE').pipe(
      Config.withDefault('/Applications/Visual Studio Code.app/Contents/MacOS/Code')
    );
    yield* Effect.tryPromise(() =>
      runTests({
        vscodeExecutablePath: executable,
        extensionDevelopmentPath: root,
        extensionTestsPath: `${root}dist/hostTest.cjs`,
        launchArgs: [
          `${root}workspace`,
          '--user-data-dir',
          `${tmpdir()}/aura-poc-${process.pid}`,
          '--disable-extensions',
          '--skip-welcome',
          '--skip-release-notes',
          '--log',
          'trace'
        ]
      })
    );
  })
);
