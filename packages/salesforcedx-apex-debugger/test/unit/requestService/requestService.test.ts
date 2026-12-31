/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { gzipSync } from 'node:zlib';
import {
  CLIENT_ID,
  DEFAULT_CONNECTION_TIMEOUT_MS,
  ENV_HTTPS_PROXY,
  ENV_HTTP_PROXY,
  ENV_SF_TARGET_ORG,
  ENV_SF_ORG_INSTANCE_URL
} from '../../../src/constants';
import { BaseCommand } from '../../../src/requestService/baseCommand';
import {
  createRequestConfig,
  executeRequest,
  getRequestEnvVars,
  type RequestConfig
} from '../../../src/requestService/requestService';

const testCommandUrl = 'this.is.a.test/location';
const testRequestBody = '{"name":"Café"}';
class TestCommand extends BaseCommand {
  constructor(
    queryString?: string,
    private readonly request?: string
  ) {
    super(queryString);
  }

  public getCommandUrl(): string {
    return testCommandUrl;
  }
  public getRequest(): string | undefined {
    return this.request;
  }
}

describe('Debugger requests', () => {
  const testProxyUrl = 'https://imma.proxy.url.com';
  const testInstanceUrl = 'https://where.is/the/instance';
  const testAccessToken = 'totallyfake-access-token-not-real-1234';

  it('keeps config updates separate across sessions', () => {
    const requestConfig = createRequestConfig();
    const otherRequestConfig = createRequestConfig();
    requestConfig.connectionTimeoutMs = 1000;
    requestConfig.proxyStrictSSL = true;

    expect(otherRequestConfig.connectionTimeoutMs).toBe(DEFAULT_CONNECTION_TIMEOUT_MS);
    expect(otherRequestConfig.proxyStrictSSL).toBe(false);
  });

  it('Should have default timeout.', () => {
    expect(createRequestConfig().connectionTimeoutMs).toEqual(DEFAULT_CONNECTION_TIMEOUT_MS);
  });

  describe('getRequestEnvVars()', () => {
    it('should not include request specific properties if not set.', () => {
      const envVars = getRequestEnvVars(createRequestConfig());
      expect(envVars).toEqual(process.env);
    });

    it('Should include request specific properties if defined.', () => {
      const envVars = getRequestEnvVars({
        proxyUrl: testProxyUrl,
        instanceUrl: testInstanceUrl,
        accessToken: testAccessToken
      });

      expect(envVars[ENV_HTTP_PROXY]).toEqual(testProxyUrl);
      expect(envVars[ENV_HTTPS_PROXY]).toEqual(testProxyUrl);
      expect(envVars[ENV_SF_ORG_INSTANCE_URL]).toEqual(testInstanceUrl);
      expect(envVars[ENV_SF_TARGET_ORG]).toEqual(testAccessToken);
    });
  });

  describe('executeRequest()', () => {
    const postCommand = new TestCommand(undefined, testRequestBody);
    const getCommand = new TestCommand('name=Caf%C3%A9');
    const proxyEnvNames = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy'] as const;
    const server = createServer();
    let serverUrl: string;
    let requestConfig: RequestConfig;
    let execute: ReturnType<typeof executeRequest>;
    let savedProxyEnv: Partial<Record<(typeof proxyEnvNames)[number], string>> = {};

    beforeEach(async () => {
      savedProxyEnv = {};
      for (const name of proxyEnvNames) {
        savedProxyEnv[name] = process.env[name];
        delete process.env[name];
      }
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
      serverUrl = `http://127.0.0.1:${address.port}`;
      requestConfig = createRequestConfig();
      execute = executeRequest(requestConfig);
      requestConfig.instanceUrl = serverUrl;
      requestConfig.accessToken = testAccessToken;
    });

    afterEach(async () => {
      for (const name of proxyEnvNames) {
        const saved = savedProxyEnv[name];
        if (saved === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = saved;
        }
      }
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
      server.removeAllListeners('request');
    });

    it.each([false, true])('sends GET and POST with the configured transport (proxy: %s)', async useProxy => {
      requestConfig.proxyAuthorization = 'Basic dGVzdDp0ZXN0';
      if (useProxy) {
        requestConfig.proxyUrl = serverUrl;
        requestConfig.instanceUrl = 'http://salesforce.invalid';
      }
      server.on('request', (request, response) => {
        let body = '';
        request.setEncoding('utf8').on('data', (chunk: string) => (body += chunk));
        request.on('end', () => {
          response.end(JSON.stringify({ method: request.method, url: request.url, headers: request.headers, body }));
        });
      });
      const requestPath = `${useProxy ? requestConfig.instanceUrl : ''}/${testCommandUrl}`;
      const headers = {
        'content-type': 'application/json;charset=utf-8',
        accept: 'application/json',
        authorization: `OAuth ${testAccessToken}`,
        'sforce-call-options': `client=${CLIENT_ID}`,
        ...(useProxy ? { 'proxy-authorization': requestConfig.proxyAuthorization } : {})
      };

      const post: unknown = JSON.parse(await execute(postCommand));
      expect(post).toMatchObject({
        method: 'POST',
        url: requestPath,
        body: testRequestBody,
        headers: { ...headers, 'content-length': String(Buffer.byteLength(testRequestBody)) }
      });

      const get: unknown = JSON.parse(await execute(getCommand, 'GET'));
      expect(get).toMatchObject({ method: 'GET', url: `${requestPath}?name=Caf%C3%A9`, body: '', headers });
      if (!useProxy) {
        expect(post).not.toHaveProperty('headers.proxy-authorization');
        expect(get).not.toHaveProperty('headers.proxy-authorization');
      }
    });

    it('uses HTTP_PROXY from the environment when no proxy is configured', async () => {
      process.env.HTTP_PROXY = serverUrl;
      requestConfig.instanceUrl = 'http://salesforce.invalid';
      server.on('request', (_request, response) => {
        response.end('via env proxy');
      });

      await expect(execute(getCommand, 'GET')).resolves.toBe('via env proxy');
    });

    it.each([200, 400])('preserves the response body for HTTP %i', async status => {
      const body = '{"message":"Réponse"}';
      server.on('request', (_request, response) => {
        response.writeHead(status, { 'content-encoding': 'gzip' });
        response.end(gzipSync(body));
      });
      const result = execute(postCommand);
      if (status === 200) {
        await expect(result).resolves.toBe(body);
      } else {
        await expect(result).rejects.toBe(body);
      }
    });

    it('returns an empty body for an empty successful POST response', async () => {
      requestConfig.connectionTimeoutMs = 0;
      server.on('request', (_request, response) => {
        response.writeHead(204).end();
      });
      await expect(execute(new TestCommand())).resolves.toBe('');
    });

    it('times out while reading the response body', async () => {
      requestConfig.connectionTimeoutMs = 200;
      const sendHeaders = vi.fn<RequestListener>((_request, response) => {
        response.writeHead(200);
        response.flushHeaders();
      });
      server.once('request', sendHeaders);
      await expect(execute(postCommand)).rejects.toMatch(/timed out/i);
      expect(sendHeaders).toHaveBeenCalledOnce();
    });
  });
});
