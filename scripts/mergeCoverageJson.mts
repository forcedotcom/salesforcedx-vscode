#!/usr/bin/env node
/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Arr from 'effect/Array';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Path from 'effect/Path';
import type { PlatformError } from 'effect/PlatformError';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';

const coverageJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const coveragePattern = '{coverage,**/*/coverage}/coverage-final.json';
// glob defaults to case-insensitive matching on macOS and Windows; Effect glob is always case-sensitive.
const sourcePattern = `./packages/${
  process.platform === 'darwin' || process.platform === 'win32'
    ? coveragePattern.replaceAll(/[a-z]/g, letter => `[${letter}${letter.toUpperCase()}]`)
    : coveragePattern
}`;

const globTraversalOrder = Effect.fn('globTraversalOrder')(function* (files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const matches = Arr.groupBy(files, file => path.dirname(file));
  const directories = new Set(
    files.flatMap(file => {
      const segments = file.split('/');
      return segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join('/'));
    })
  );
  const ordered = yield* Ref.make<string[]>([]);

  // glob's path-scurry reverses native readdir entries and launches subwalks concurrently.
  // Its literal report match uses lstat independently of the containing directory's readdir.
  // Only revisit ancestors of Effect's matches; FileSystem.glob still owns matching and symlink policy.
  const walkDirectory = Effect.fn('globTraversalOrder.walkDirectory')(
    (directory: string): Effect.Effect<void, PlatformError> =>
      Effect.all(
        [
          Effect.forEach(
            matches[directory] ?? [],
            file => fs.lstat(file).pipe(Effect.andThen(Ref.update(ordered, previous => [...previous, file]))),
            { concurrency: 'unbounded', discard: true }
          ),
          fs.readDirectory(directory).pipe(
            Effect.map(entries => entries.toReversed().map(name => `${directory}/${name}`)),
            Effect.flatMap(entries =>
              Effect.forEach(
                entries.filter(file => directories.has(file)),
                walkDirectory,
                {
                  concurrency: 'unbounded',
                  discard: true
                }
              )
            )
          )
        ],
        { concurrency: 'unbounded', discard: true }
      )
  );

  yield* Effect.forEach(
    [...directories].filter(directory => !directory.includes('/')),
    walkDirectory,
    { concurrency: 'unbounded', discard: true }
  );
  return yield* Ref.get(ordered);
});

export const mergeCoverageJson = Effect.fn('mergeCoverageJson')(function* (outputDir: string = 'coverage') {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const destinationFile = path.join(outputDir, 'combined-coverage-final.json');

  // Match packages/**/coverage/coverage-final.json, including coverage directly under packages.
  // Unlike Effect's **, glob's ** could consume a symlink before the literal coverage segment.
  // The explicit * follows that link without recursively walking its target.
  const files = yield* fs.glob(sourcePattern).pipe(Effect.flatMap(globTraversalOrder));

  // Merge sequentially in glob traversal order: later files replace duplicate keys, not their counters.
  const combinedCoverage = yield* Effect.reduce(
    files,
    () => ({}),
    (combined, file) =>
      fs.readFileString(file).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(coverageJson)),
        Effect.map(coverage => ({ ...combined, ...coverage })),
        Effect.tap(() => Console.log(`Merged ${file}`))
      )
  );

  // Ensure the destination directory exists before writing the combined coverage data.
  yield* fs.makeDirectory(path.dirname(destinationFile), { recursive: true });
  yield* fs.writeFileString(destinationFile, JSON.stringify(combinedCoverage, undefined, 2));
  yield* Console.log(`Combined coverage written to ${destinationFile}`);
});

if (import.meta.main) {
  // Get the output directory from the command line arguments or default to 'coverage'.
  mergeCoverageJson(process.argv[2] || undefined).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
