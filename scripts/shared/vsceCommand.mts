/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Command from '@effect/platform/Command';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

const VsceManifest = Schema.parseJson(Schema.Struct({ bin: Schema.Struct({ vsce: Schema.NonEmptyString }) }));

// Run the package's JavaScript executable with Node, not a platform-specific package-manager shim.
export const vsceCommand = Effect.fn('vsceCommand')(function* (
  args: readonly string[],
  manifestUrl: URL = new URL(import.meta.resolve('@vscode/vsce/package.json'))
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const manifestPath = yield* path.fromFileUrl(manifestUrl);
  const manifest = yield* fs.readFileString(manifestPath).pipe(Effect.flatMap(Schema.decode(VsceManifest)));
  return Command.make(process.execPath, path.resolve(path.dirname(manifestPath), manifest.bin.vsce), ...args);
});
