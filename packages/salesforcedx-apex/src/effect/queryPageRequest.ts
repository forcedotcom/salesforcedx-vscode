/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Connection } from '@salesforce/core';
import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import * as Effect from 'effect/Effect';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';

/** Fetches and decodes one REST or Tooling page, starting at the SOQL or continuing from its cursor. */
export const makeQueryPageRequest = <S extends Schema.ConstraintDecoder<unknown, never>>(
  connection: Connection,
  { soql, tooling, scanAll }: { soql: string; tooling?: boolean; scanAll?: boolean },
  recordSchema: S
) => {
  const decode = Schema.decodeUnknownEffect(QueryEnvelope(Schema.Unknown.pipe(Schema.decodeTo(recordSchema))));
  return (nextRecordsUrl?: string) =>
    Effect.tryPromise(async () => {
      if (tooling) {
        if (!isUndefined(nextRecordsUrl)) return connection.tooling.queryMore(nextRecordsUrl);
        return isUndefined(scanAll) ? connection.tooling.query(soql) : connection.tooling.query(soql, { scanAll });
      }
      // Read raw REST pages: jsforce's Query defaults `done` and can drop `nextRecordsUrl`.
      return connection.request(
        isUndefined(nextRecordsUrl)
          ? `/${scanAll ? 'queryAll' : 'query'}?q=${encodeURIComponent(soql)}`
          : // Like jsforce queryMore, use the locator against this connection's REST base URL.
            `/query/${nextRecordsUrl.slice(nextRecordsUrl.lastIndexOf('/') + 1)}`
      );
    }).pipe(Effect.flatMap(decode));
};
