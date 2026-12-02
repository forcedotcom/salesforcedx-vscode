/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ChannelService,
  NotificationModeService,
  PromptService,
  type QueryOptions,
  type QueryPage,
  QueryService,
  SettingsService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { executeQuery } from 'salesforcedx-vscode-services/src/services/queryExecute';
import { runSoqlQuery } from '../../src/commands/dataQuery';
import { runQuery } from '../../src/editor/queryRunner';
import { prepareQuery } from '../../src/prepareQuery';

const services = { ChannelService, NotificationModeService, PromptService, QueryService, SettingsService };
const cursor = '/services/data/v66.0/query/next';
const records = [1, 2, 3, 4].map(Id => ({ Id, attributes: { type: 'Account' } }));

describe.each(['Builder', 'REST command', 'Tooling command'] as const)('%s pagination', caller => {
  const run = (maxRows: number, laterPage: 'success' | 'rejected' | 'malformed' = 'success') => {
    const query = vi.fn().mockResolvedValue({
      totalSize: 4,
      records: records.slice(0, 2),
      done: false,
      nextRecordsUrl: cursor
    });
    const queryMore = vi.fn();
    if (laterPage === 'rejected') {
      queryMore.mockRejectedValue(new Error('later page unavailable'));
    } else {
      queryMore.mockResolvedValue({
        totalSize: 4,
        records: laterPage === 'malformed' ? [123] : records.slice(2),
        done: true,
        // A terminal page must stop even when a cursor is present.
        nextRecordsUrl: '/must-not-fetch'
      });
    }
    const unusedApi = { query: vi.fn(), queryMore: vi.fn() };
    const selectedApi = { query, queryMore };
    const connection = (caller === 'Tooling command'
      ? { ...unusedApi, tooling: selectedApi }
      : { ...selectedApi, tooling: unusedApi }) as unknown as Connection;
    const decodedPages: unknown[] = [];
    const queryService: QueryService['Service'] = {
      query: <A, E, R>(options: QueryOptions, decodePage: (input: unknown) => Effect.Effect<QueryPage<A>, E, R>) =>
        executeQuery<A, E, R>(connection, options, input =>
          decodePage(input).pipe(Effect.tap(page => Effect.sync(() => decodedPages.push(page))))
        )
    };
    const result = (
      caller === 'Builder'
        ? runQuery('SELECT Id FROM Account ALL ROWS;', { maxRows })
        : runSoqlQuery(prepareQuery('SELECT Id FROM Account ALL ROWS;'), caller === 'Tooling command')
    ).pipe(
      Effect.provideService(ExtensionProviderService, {
        getServicesApi: Effect.succeed({ v2: { services } } as never)
      }),
      Effect.provideService(QueryService, queryService),
      Effect.provideService(ChannelService, { appendToChannel: () => Effect.void } as never),
      Effect.provideService(NotificationModeService, { getProgressLocation: () => Effect.succeed(15) } as never),
      Effect.provideService(PromptService, {
        withProgress:
          () =>
          <A, E, R>(self: Effect.Effect<A, E, R>) =>
            self
      } as never),
      Effect.provideService(SettingsService, { getValueOrElse: () => Effect.succeed(maxRows) } as never)
    );
    return { result, query, queryMore, unusedApi, decodedPages };
  };

  it.each([
    { limit: 10, count: 4, moreCalls: 1 },
    { limit: 3, count: 3, moreCalls: 1 },
    { limit: 2, count: 2, moreCalls: 0 }
  ])('collects $count rows with limit $limit, fetching only needed pages', async ({ limit, count, moreCalls }) => {
    const { result, query, queryMore, unusedApi, decodedPages } = run(limit);
    expect(await Effect.runPromise(result)).toEqual({
      done: true,
      totalSize: 4,
      records: records.slice(0, count).map(record => (caller === 'Builder' ? { Id: record.Id } : record))
    });
    expect(query).toHaveBeenCalledExactlyOnceWith('SELECT Id FROM Account', { scanAll: true });
    expect(queryMore).toHaveBeenCalledTimes(moreCalls);
    if (moreCalls) expect(queryMore).toHaveBeenCalledWith(cursor);
    expect(unusedApi.query).not.toHaveBeenCalled();
    expect(unusedApi.queryMore).not.toHaveBeenCalled();
    expect(decodedPages[0]).toMatchObject({ done: false, nextRecordsUrl: cursor });
  });

  it.each(['rejected', 'malformed'] as const)('fails collection for a %s later page', async failure => {
    const { result, queryMore } = run(10, failure);
    await expect(Effect.runPromise(result)).rejects.toThrow();
    expect(queryMore).toHaveBeenCalledExactlyOnceWith(cursor);
  });
});
