/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ConnectionService, QueryService, type QueryOptions, type QueryPage } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { executeQuery } from './queryExecute.js';

export const QueryServiceLayer = Layer.effect(
  QueryService,
  Effect.gen(function* () {
    const connections = yield* ConnectionService;
    const query = Effect.fn('QueryService.query')(
      <Record, DecodeError, DecodeServices>(
        options: QueryOptions,
        decodePage: (input: unknown) => Effect.Effect<QueryPage<Record>, DecodeError, DecodeServices>
      ) =>
        (options.orgId ? connections.getConnectionForOrg(options.orgId) : connections.getConnection()).pipe(
          Effect.flatMap(connection => executeQuery(connection, options, decodePage))
        )
    );
    return QueryService.of({ query });
  })
);
