/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ConnectionService, QueryService, type QueryOptions } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Schema from 'effect/Schema';
import { executeQuery } from './queryExecute.js';

export const QueryServiceLayer = Layer.effect(
  QueryService,
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const query = Effect.fn('QueryService.query')(
      <S extends Schema.ConstraintDecoder<unknown, never>>(options: QueryOptions, recordSchema: S) =>
        (options.orgId ? connections.getConnectionForOrg(options.orgId) : connections.getConnection()).pipe(
          Effect.flatMap(connection => executeQuery(connection, options, recordSchema))
        )
    );
    return QueryService.of({ query });
  })
);
