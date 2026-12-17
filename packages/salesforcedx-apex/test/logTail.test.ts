/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type Connection, Logger, type Org } from '@salesforce/core';
import { LogService } from '../src/logs/logService';

const startedAt = '2026-10-23T12:00:00.000Z';
const userId = '0053t000007OxppAAC';
const log = (id: string) => ({ Id: `07L00000000000${id}AAA`, StartTime: startedAt, LogLength: 10, Status: 'Success' });
const first = log('1');
const second = log('2');
const complete = (...records: Array<ReturnType<typeof log>>) => ({ done: true, totalSize: records.length, records });

const setup = () => {
  const query = vi.fn().mockResolvedValue(complete());
  const queryMore = vi.fn();
  const request = vi.fn().mockResolvedValue('body');
  const connection = { tooling: { query, queryMore }, request, getAuthInfoFields: () => ({ userId }) };
  const org = { getConnection: () => connection } as unknown as Org;
  return { query, queryMore, request, org, service: new LogService(connection as unknown as Connection) };
};

describe('LogService.tail', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(startedAt) });
    vi.spyOn(Logger, 'child').mockResolvedValue({ debug: vi.fn() } as unknown as Logger);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('recovers from failed pages and bodies and delivers late log IDs at the same timestamp once', async () => {
    const { query, queryMore, request, org, service } = setup();
    query
      .mockResolvedValueOnce({ done: false, totalSize: 2, records: [second], nextRecordsUrl: '/next' })
      .mockResolvedValue(complete(first, second));
    queryMore.mockRejectedValueOnce(new Error('page failed'));
    request
      .mockResolvedValueOnce('second')
      .mockRejectedValueOnce(new Error('body failed'))
      .mockResolvedValueOnce('first');
    const tailer = vi.fn();
    const listenerCount = process.listenerCount('SIGINT');
    const tailing = service.tail(org, tailer);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(tailer.mock.calls).toEqual([['second']]);
      expect(queryMore).toHaveBeenCalledWith('/next');
      expect(query.mock.calls[0][0]).toContain(`WHERE LogUserId = '${userId}' AND StartTime >= ${startedAt}`);
      await vi.advanceTimersByTimeAsync(2000);
      expect(tailer.mock.calls).toEqual([['second']]);
      await vi.advanceTimersByTimeAsync(4000);
      expect(tailer.mock.calls).toEqual([['second'], ['first']]);
      expect(request).toHaveBeenCalledTimes(3);
    } finally {
      process.emit('SIGINT');
      await tailing;
    }
    expect(process.listenerCount('SIGINT')).toBe(listenerCount);
    const queryCount = query.mock.calls.length;
    await vi.advanceTimersByTimeAsync(4000);
    expect(query).toHaveBeenCalledTimes(queryCount);
  });

  it('rejects on timeout and removes the signal listener even while a request is pending', async () => {
    const { query, org, service } = setup();
    query.mockImplementation(() => new Promise(() => {}));
    const listenerCount = process.listenerCount('SIGINT');
    const tailing = expect(service.tail(org)).rejects.toThrow('Timed out while listening for Apex logs.');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await tailing;
    expect(process.listenerCount('SIGINT')).toBe(listenerCount);
  });
});
