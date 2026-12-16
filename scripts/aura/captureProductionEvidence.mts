/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/encoding/Base64';
import * as Schema from 'effect/Schema';

class ProductionEvidenceError extends Schema.TaggedError<ProductionEvidenceError>()('ProductionEvidenceError', {
  message: Schema.String
}) {}

/** Reassembles bounded remote-console messages; rejects missing or conflicting chunks. */
export const decodeProductionEvidence = Effect.fn('decodeProductionEvidence')(function* (log: string) {
  const legacy = [
    ...log.matchAll(/AURA_PRODUCTION_(EVIDENCE|OFF|COMMANDS)(?:[ \t]+message=|[ \t]+)"?([A-Za-z0-9+/=]+)/g)
  ].map(match => ({ kind: match[1], encoded: match[2] }));
  const runs = Arr.groupBy(
    [
      ...log.matchAll(
        /AURA_PRODUCTION_(EVIDENCE|OFF|COMMANDS)_CHUNK_([\da-f-]+)_(\d+)_(\d+)(?:[ \t]+message=|[ \t]+)"?([A-Za-z0-9+/=]+)/g
      )
    ],
    match => `${match[1]}_${match[2]}`
  );
  const chunked = yield* Effect.forEach(Object.entries(runs), ([runId, messages]) =>
    Effect.gen(function* () {
      const count = Number(messages[0][4]);
      const chunks = new Map(messages.map(match => [Number(match[3]), match[5]]));
      if (
        chunks.size !== count ||
        messages.some(match => Number(match[4]) !== count || chunks.get(Number(match[3])) !== match[5]) ||
        [...chunks.keys()].some(index => index >= count)
      )
        return yield* new ProductionEvidenceError({
          message: `Incomplete or conflicting production evidence: ${runId}`
        });
      return {
        kind: messages[0][1],
        encoded: [...chunks]
          .toSorted(([left], [right]) => left - right)
          .map(([, chunk]) => chunk)
          .join('')
      };
    })
  );
  const captures = [...legacy, ...chunked];
  if (captures.length === 0)
    return yield* new ProductionEvidenceError({ message: 'No production evidence in supplied log' });
  return yield* Effect.forEach(captures, ({ kind, encoded }) =>
    Encoding.decodeString(encoded).pipe(
      Effect.fromResult,
      Effect.map(text => ({ kind, text }))
    )
  );
});
