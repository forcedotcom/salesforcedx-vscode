/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MockInstance as VitestMockInstance } from 'vitest';
import { Client as FayeClient } from 'faye';
import { StreamingClient, StreamingClientInfoBuilder } from '../../../src/core/streamingClient';

describe('Debugger streaming client', () => {
  describe('Helpers', () => {
    it('Should set & get replay ID', () => {
      const client = new StreamingClient(
        'https://www.salesforce.com',
        { accessToken: '123' },
        new StreamingClientInfoBuilder().build()
      );
      client.setReplayId(2);

      expect(client.getReplayId()).toBe(2);
    });
  });

  describe('Faye', () => {
    let fayeHeaderSpy: VitestMockInstance;

    beforeEach(() => {
      fayeHeaderSpy = vi.spyOn(FayeClient.prototype, 'setHeader').mockImplementation(() => {});
    });

    it('Should set headers', () => {
      const client = new StreamingClient(
        'https://www.salesforce.com',
        { accessToken: '123' },
        new StreamingClientInfoBuilder().build()
      );

      expect(fayeHeaderSpy).toHaveBeenCalledTimes(2);
      expect(fayeHeaderSpy).toHaveBeenNthCalledWith(1, 'Authorization', 'OAuth 123');
      expect(fayeHeaderSpy).toHaveBeenNthCalledWith(2, 'Content-Type', 'application/json');
      expect(client.getReplayId()).toBe(-1);
    });
  });
});
