/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { QueryService } from '@salesforce/vscode-services/v2';
import { runQuery } from '../../../src/editor/queryRunner';

describe('runQuery ALL ROWS handling', () => {
  const run = (queryText: string) => {
    const query = vi.fn((_options: unknown, _recordSchema: unknown) =>
      Effect.succeed({ records: Stream.empty, totalSize: 0 })
    );
    return Effect.runPromise(
      runQuery(queryText).pipe(
        Effect.provideService(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: { services: { QueryService } }
          } as never)
        }),
        Effect.provideService(QueryService, { query } as unknown as QueryService['Service'])
      ) as Effect.Effect<unknown, unknown, never>
    ).then(() => query);
  };

  it('strips trailing ALL ROWS and passes scanAll true', async () => {
    const query = await run('SELECT Id FROM Account ALL ROWS');
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ soql: 'SELECT Id FROM Account', scanAll: true }),
      expect.anything()
    );
  });

  it('passes scanAll false and unchanged text when ALL ROWS is absent', async () => {
    const query = await run('SELECT Id FROM Account');
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ soql: 'SELECT Id FROM Account', scanAll: false }),
      expect.anything()
    );
  });

  it('sends cleaned SOQL for Builder and LSP validation', async () => {
    const query = await run('// this is a comment\nSELECT Id, Name FROM Account;');

    expect(query).toHaveBeenCalledWith({ soql: 'SELECT Id, Name FROM Account', scanAll: false }, expect.anything());
  });
});
