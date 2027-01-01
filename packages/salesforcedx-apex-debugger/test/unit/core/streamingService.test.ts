/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { BayeuxControlRequestBatch } from '@salesforce/effect-schemas/api/cometdControl';
import * as Schema from 'effect/Schema';
import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  request as forwardRequest,
  type Server,
  type ServerResponse
} from 'node:http';
import { text } from 'node:stream/consumers';
import { type DebuggerMessage } from '../../../src/core/debuggerEvent';
import { StreamingService } from '../../../src/core/streamingService';
import { createRequestConfig, type RequestConfig } from '../../../src/requestService/requestService';

const systemChannel = '/systemTopic/ApexDebuggerSystemEvent';
const userChannel = '/systemTopic/ApexDebuggerEvent';

type BayeuxRequest = BayeuxControlRequestBatch[number];
const decodeRequests = Schema.decodeUnknownSync(BayeuxControlRequestBatch);

const acknowledge = (message: BayeuxRequest) => ({ ...message, successful: true });
const event = (channel: string, replayId: number, Type: DebuggerMessage['sobject']['Type']) => ({
  channel,
  data: { event: { replayId }, sobject: { SessionId: '07aFAKE', RequestId: '07cFAKE', Type } }
});

const listen = async (server: Server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP address');
  }
  return address.port;
};

describe('Apex debugger CometD transport', () => {
  const servers: Server[] = [];
  let service: StreamingService;
  let requestConfig: RequestConfig;
  let requests: Array<{ message: BayeuxRequest; url?: string; authorization?: string; proxyAuthorization?: string }>;

  const serve = async (respond: (message: BayeuxRequest) => unknown[] | Promise<unknown[]>) => {
    const respondToRequest = async (request: IncomingMessage, response: ServerResponse) => {
      response.setHeader('Content-Type', 'application/json');
      if (request.method === 'GET') {
        response.end(JSON.stringify([{ version: '67.0', label: 'Summer', url: '/services/data/v67.0' }]));
        return;
      }
      const [message] = decodeRequests(JSON.parse(await text(request)));
      requests.push({
        message,
        url: request.url,
        authorization: request.headers.authorization,
        proxyAuthorization: request.headers['proxy-authorization']
      });
      response.end(JSON.stringify(await respond(message)));
    };
    const server = createServer((request, response) => {
      respondToRequest(request, response).catch(error => response.destroy(error));
    });
    servers.push(server);
    const port = await listen(server);
    requestConfig.instanceUrl = `http://127.0.0.1:${port}`;
    return port;
  };

  const handlers = () => ({
    connected: vi.fn(),
    disconnected: vi.fn(),
    error: vi.fn(),
    acceptsMessage: () => true,
    message: vi.fn<(message: DebuggerMessage) => void>()
  });

  beforeEach(() => {
    service = new StreamingService();
    requestConfig = createRequestConfig();
    requestConfig.accessToken = 'test-token';
    requests = [];
  });

  afterEach(async () => {
    await service.disconnect();
    await Promise.all(
      servers.splice(0).map(async server => {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
      })
    );
  });

  it('waits for both acknowledgements and resumes each channel without redelivering processed events', async () => {
    const secondSubscribe = Promise.withResolvers<void>();
    const secondAck = Promise.withResolvers<void>();
    const reconnect = Promise.withResolvers<void>();
    let handshakes = 0;
    let connects = 0;
    await serve(async message => {
      if (message.channel === '/meta/handshake') {
        return [{ ...acknowledge(message), clientId: `client-${++handshakes}` }];
      }
      if (message.channel === '/meta/connect' && connects++ > 0) {
        if (message.clientId === 'client-1') {
          await reconnect.promise;
          return [{ channel: message.channel, successful: false, advice: { reconnect: 'handshake', interval: 0 } }];
        }
        return [{ ...acknowledge(message), advice: { reconnect: 'retry', interval: 100 } }];
      }
      if (message.channel === '/meta/subscribe' && message.clientId === 'client-1') {
        if (message.subscription === userChannel) {
          secondSubscribe.resolve();
          await secondAck.promise;
          return [
            { channel: userChannel, data: { event: { replayId: 11 }, payload: { Type: 'Debug' } } },
            acknowledge(message),
            event(userChannel, 12, 'Debug')
          ];
        }
        return [event(systemChannel, 7, 'RequestStarted'), acknowledge(message)];
      }
      if (message.channel === '/meta/subscribe' && message.clientId === 'client-2') {
        return message.subscription === systemChannel
          ? [acknowledge(message), event(systemChannel, 7, 'RequestStarted'), event(systemChannel, 12, 'Stopped')]
          : [acknowledge(message), event(userChannel, 12, 'Debug'), event(userChannel, 13, 'Debug')];
      }
      return [acknowledge(message)];
    });

    const callbacks = handlers();
    const ready = vi.fn();
    const subscribed = service.subscribe(requestConfig, callbacks).then(ready);
    await secondSubscribe.promise;
    expect(callbacks.connected.mock.calls).toEqual([[systemChannel]]);
    expect(ready).not.toHaveBeenCalled();
    secondAck.resolve();
    await subscribed;
    expect(ready).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(callbacks.message).toHaveBeenCalledTimes(2));
    reconnect.resolve();
    await vi.waitFor(() => expect(callbacks.message).toHaveBeenCalledTimes(4));
    await service.disconnect();

    const subscriptions = requests.flatMap(({ message }) =>
      message.channel === '/meta/subscribe' ? [[message.clientId, message.ext?.replay]] : []
    );
    expect(subscriptions.slice(0, 2)).toEqual([
      ['client-1', { [systemChannel]: -1 }],
      ['client-1', { [userChannel]: -1 }]
    ]);
    expect(subscriptions.slice(2)).toEqual(
      expect.arrayContaining([
        ['client-2', { [systemChannel]: 7 }],
        ['client-2', { [userChannel]: 12 }]
      ])
    );
    expect(callbacks.message.mock.calls.map(([message]) => [message.sobject.Type, message.event.replayId])).toEqual(
      expect.arrayContaining([
        ['RequestStarted', 7],
        ['Debug', 12],
        ['Stopped', 12],
        ['Debug', 13]
      ])
    );
    expect(callbacks.error).not.toHaveBeenCalled();
    expect(requests.every(({ url }) => url === '/cometd/41.0')).toBe(true);
    expect(requests.at(-1)?.message).toMatchObject({ channel: '/meta/disconnect', clientId: 'client-2' });
  });

  it('unsubscribes and disconnects when the second subscription is rejected', async () => {
    await serve(message => {
      if (message.channel === '/meta/subscribe' && message.subscription === userChannel) {
        return [{ ...message, successful: false, error: '403::Subscription denied' }];
      }
      return [{ ...acknowledge(message), clientId: 'client-1', advice: { interval: 100 } }];
    });
    const callbacks = handlers();
    await expect(service.subscribe(requestConfig, callbacks)).resolves.toBe(false);
    expect(callbacks.error).toHaveBeenCalledWith('403::Subscription denied');
    expect(callbacks.disconnected.mock.calls).toEqual([[systemChannel]]);
    expect(requests.map(({ message }) => message)).toContainEqual({
      channel: '/meta/unsubscribe',
      clientId: 'client-1',
      subscription: systemChannel
    });
    expect(requests.at(-1)?.message).toEqual({ channel: '/meta/disconnect', clientId: 'client-1' });
  });

  it('cancels a pending acknowledgement on disconnect', async () => {
    const pending = Promise.withResolvers<void>();
    const ack = Promise.withResolvers<void>();
    await serve(async message => {
      if (message.channel === '/meta/subscribe' && message.subscription === userChannel) {
        pending.resolve();
        await ack.promise;
      }
      return [{ ...acknowledge(message), clientId: 'client-1', advice: { interval: 100 } }];
    });

    const callbacks = handlers();
    const subscribed = service.subscribe(requestConfig, callbacks);
    await pending.promise;
    await service.disconnect();
    ack.resolve();
    await expect(subscribed).resolves.toBe(false);
    expect(callbacks.connected.mock.calls).toEqual([[systemChannel]]);
    expect(callbacks.error).not.toHaveBeenCalled();
    expect(requests.at(-1)?.message).toMatchObject({ channel: '/meta/disconnect' });
  });

  it('does not open a connection when launch obtains credentials after disconnect', async () => {
    await serve(message => [{ ...acknowledge(message), clientId: 'client-1', advice: { interval: 100 } }]);
    await service.disconnect();
    await expect(service.subscribe(requestConfig, handlers())).resolves.toBe(false);
    expect(requests).toHaveLength(0);
  });

  it('authenticates at the workspace proxy without forwarding proxy credentials to Salesforce', async () => {
    const port = await serve(message => [{ ...acknowledge(message), clientId: 'client-1', advice: { interval: 100 } }]);
    const proxyHeaders: Array<string | undefined> = [];
    const proxy = createServer((request, response) => {
      const { 'proxy-authorization': proxyAuthorization, ...headers } = request.headers;
      proxyHeaders.push(proxyAuthorization);
      if (proxyAuthorization !== 'Basic test-proxy-auth') {
        response.writeHead(407).end();
        return;
      }
      const path = new URL(request.url ?? 'http://127.0.0.1').pathname;
      const upstream = forwardRequest({ host: '127.0.0.1', port, path, method: request.method, headers }, result => {
        response.writeHead(result.statusCode ?? 500, result.headers);
        result.pipe(response);
      });
      upstream.on('error', () => response.destroy());
      request.pipe(upstream);
      response.on('close', () => upstream.destroy());
    });
    servers.push(proxy);
    requestConfig.proxyUrl = `http://127.0.0.1:${await listen(proxy)}`;
    requestConfig.proxyAuthorization = 'Basic test-proxy-auth';

    await expect(service.subscribe(requestConfig, handlers())).resolves.toBe(true);
    await service.disconnect();
    expect(proxyHeaders.length).toBeGreaterThan(0);
    expect(proxyHeaders.every(header => header === 'Basic test-proxy-auth')).toBe(true);
    expect(requests[0]).toMatchObject({ authorization: 'Bearer test-token' });
    expect(requests.every(request => request.proxyAuthorization === undefined)).toBe(true);
  });
});
