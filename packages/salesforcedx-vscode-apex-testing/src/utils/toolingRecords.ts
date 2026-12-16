/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';

// Suite and package discovery can use partial results when an individual row is invalid.
export const toolingRecords =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (soql: string) =>
    Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const { records } = yield* api.v2.services.QueryService.use(service =>
        service.query({ soql, tooling: true }, Schema.Unknown)
      );
      return yield* records.pipe(Stream.filterMap(Schema.decodeUnknownResult(schema)), Stream.runCollect);
    });
