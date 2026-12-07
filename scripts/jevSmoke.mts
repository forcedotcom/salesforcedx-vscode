/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeServices from '@effect/platform-node/NodeServices';
import { Effect, Schema } from 'effect';
import * as FileSystem from 'effect/FileSystem';
import { classifyWithJev } from './shared/categoryJev.mts';

class UnexpectedJevClassification extends Schema.TaggedError<UnexpectedJevClassification>()(
  'UnexpectedJevClassification',
  { message: Schema.String }
) {}

Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const policy = yield* fs.readFileString('APPROVAL_POLICY.md');
  const filename = 'src/example.ts';
  const diff =
    'diff --git a/src/example.ts b/src/example.ts\n--- a/src/example.ts\n+++ b/src/example.ts\n@@ -1 +1,2 @@\n+// This value is public.\n export const value = 1;\n';
  const result = yield* classifyWithJev({
    policy,
    files: [{ filename, diff }],
    hasCoveredHunks: false
  });
  if (result.uncoveredFiles.length > 0 || !result.categories.includes('format-or-comments')) {
    return yield* new UnexpectedJevClassification({ message: 'Jev did not classify the comment addition' });
  }
  yield* Effect.log('Live Jev classified the comment addition as format-or-comments');
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
