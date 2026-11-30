/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as FileSystem from '@effect/platform/FileSystem';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as Effect from 'effect/Effect';

const copyMarkupMetadata = Effect.fn('Aura.copyMarkupMetadata')(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* Effect.forEach(['out/src/tern', 'out/src/tern-server'], directory =>
    fs.remove(directory, { recursive: true, force: true })
  );
  yield* fs.makeDirectory('out/src/resources', { recursive: true });
  yield* Effect.forEach(['aura-standard.json', 'transformed-aura-system.json'], file =>
    fs.copyFile(`src/resources/${file}`, `out/src/resources/${file}`)
  );
});

copyMarkupMetadata().pipe(Effect.provide(NodeFileSystem.layer), NodeRuntime.runMain);
