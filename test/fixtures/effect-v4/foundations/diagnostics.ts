/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import { FsService, QueryService } from '@salesforce/vscode-services/v2';
import { decodeJSON, RecordSchema } from '../decoderConsumer/consumer.js';
import * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import type { PromptService } from '@salesforce/vscode-services/v2';
import { progressValue } from '../decoderConsumer/consumer.js';

Effect.succeed('V4 floating-effect control');
export const nestedRunner = Effect.gen(function* () {
  const value = Effect.runSync(Effect.succeed('V4 nested-runner control'));
  return yield* Effect.succeed(value);
});

export const decoderTypeNegatives = (fs: FsService['Service'], query: QueryService['Service']) => {
  // @ts-expect-error Caller-owned decoder services must not disappear.
  const missingJSONContext: Effect.Effect<unknown, unknown> = fs.readJSON('/caller.json', decodeJSON);
  // @ts-expect-error Schemas cannot cross the provider boundary; callers create their decoder.
  const invalidJSON = fs.readJSON('/caller.json', Schema.Unknown);
  // @ts-expect-error Queries accept a record schema, not a whole-page callback.
  const invalidQuery = query.query({ soql: 'SELECT Id FROM User' }, decodeJSON);
  const acquisition: Effect.Effect<unknown, unknown> = query.query({ soql: 'SELECT Id FROM User' }, RecordSchema);
  const recordQuery = query.query({ soql: 'SELECT Id FROM User' }, RecordSchema);
  const records = recordQuery.pipe(Effect.map(result => {
    const stream: Stream.Stream<unknown, unknown> = result.records;
    return stream;
  }));
  return { missingJSONContext, invalidJSON, invalidQuery, acquisition, records };
};

export const promptRequirementNegative = (prompt: PromptService['Service']) => {
  // @ts-expect-error Progress wrappers retain the caller's service and Scope requirements.
  const missing: Effect.Effect<unknown, unknown> = prompt.withCancellableProgress('Caller progress')(progressValue);
  return missing;
};
