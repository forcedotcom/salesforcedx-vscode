/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

/** Tooling query envelope with compatibility for abbreviated responses. */
export const QueryPageSchema = <S extends Schema.ConstraintDecoder<unknown, never>>(recordSchema: S) => {
  // Keep the caller's decoder and the existing defaults for omitted Tooling fields.
  const records = Schema.Array(recordSchema).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([])));
  return QueryEnvelope(Schema.Unknown).mapMembers(([terminal, continuing]) => [
    terminal.mapFields(fields => ({
      ...fields,
      records,
      done: fields.done.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(true as const))),
      nextRecordsUrl: Schema.optional(fields.nextRecordsUrl.schema)
    })),
    continuing.mapFields(fields => ({ ...fields, records }))
  ]);
};
