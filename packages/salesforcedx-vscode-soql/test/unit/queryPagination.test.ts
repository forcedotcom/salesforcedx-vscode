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
  QueryService,
  SettingsService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import type * as Schema from 'effect/Schema';
import { executeQuery } from 'salesforcedx-vscode-services/src/core/queryExecute';
import { runSoqlQuery } from '../../src/commands/dataQuery';
import { runQuery } from '../../src/editor/queryRunner';
import { prepareQuery } from '../../src/prepareQuery';

const services = { ChannelService, NotificationModeService, PromptService, QueryService, SettingsService };
const cursor = '/services/data/v66.0/query/next';
const nextPath = '/query/next';
const firstPath = `/queryAll?q=${encodeURIComponent('SELECT Id FROM Account')}`;
const records = [1, 2, 3, 4].map(Id => ({ Id, attributes: { type: 'Account' } }));

describe.each(['Builder', 'REST command', 'Tooling command'] as const)('%s pagination', caller => {
  const tooling = caller === 'Tooling command';
  const run = (maxRows: number, laterPage: 'success' | 'rejected' | 'malformed' = 'success') => {
    const first = {
      totalSize: 4,
      records: records.slice(0, 2),
      done: false,
      nextRecordsUrl: cursor
    };
    const next = () =>
      laterPage === 'rejected'
        ? Promise.reject(new Error('later page unavailable'))
        : Promise.resolve({
            totalSize: 4,
            records: laterPage === 'malformed' ? [123] : records.slice(2),
            done: true
          });
    const query = vi.fn().mockResolvedValue(first);
    const queryMore = vi.fn(next);
    const request = vi.fn((path: string) => (path === firstPath ? Promise.resolve(first) : next()));
    const connection = { request, tooling: { query, queryMore } } as unknown as Connection;
    const queryService: QueryService['Service'] = {
      query: <S extends Schema.ConstraintDecoder<unknown, never>>(options: QueryOptions, recordSchema: S) =>
        executeQuery<S>(connection, options, recordSchema)
    };
    const result = (
      caller === 'Builder'
        ? runQuery('SELECT Id FROM Account ALL ROWS;', { maxRows })
        : runSoqlQuery(prepareQuery('SELECT Id FROM Account ALL ROWS;'), tooling)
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
    return { result, query, queryMore, request };
  };

  it.each([
    { limit: 10, count: 4, moreCalls: 1 },
    { limit: 3, count: 3, moreCalls: 1 },
    { limit: 2, count: 2, moreCalls: 0 }
  ])('collects $count rows with limit $limit, fetching only needed pages', async ({ limit, count, moreCalls }) => {
    const { result, query, queryMore, request } = run(limit);
    expect(await Effect.runPromise(result)).toEqual({
      done: true,
      totalSize: 4,
      records: records.slice(0, count).map(record => (caller === 'Builder' ? { Id: record.Id } : record))
    });
    if (tooling) {
      expect(query).toHaveBeenCalledExactlyOnceWith('SELECT Id FROM Account', { scanAll: true });
      expect(queryMore.mock.calls).toEqual(moreCalls ? [[cursor]] : []);
      expect(request).not.toHaveBeenCalled();
    } else {
      expect(request.mock.calls).toEqual(moreCalls ? [[firstPath], [nextPath]] : [[firstPath]]);
      expect(query).not.toHaveBeenCalled();
      expect(queryMore).not.toHaveBeenCalled();
    }
  });

  it.each(['rejected', 'malformed'] as const)('fails collection for a %s later page', async failure => {
    const { result, queryMore, request } = run(10, failure);
    await expect(Effect.runPromise(result)).rejects.toThrow();
    if (tooling) {
      expect(queryMore).toHaveBeenCalledExactlyOnceWith(cursor);
    } else {
      expect(request.mock.calls).toEqual([[firstPath], [nextPath]]);
    }
  });
});
