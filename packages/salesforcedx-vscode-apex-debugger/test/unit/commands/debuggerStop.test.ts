/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { vi, type Mock as VitestMock } from 'vitest';
import { QueryEnvelope } from '@salesforce/effect-schemas/api/query';
import * as effectExtUtils from '@salesforce/effect-ext-utils';
import { Sessions } from '@salesforce/sf-core';
import { ServicesLayer, SfCipherLayer } from '@salesforce/sf-core/node';
import * as Effect from 'effect/Effect';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientResponse from 'effect/http/HttpClientResponse';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Layer from 'effect/Layer';
import {
  ConfigService,
  ConnectionService,
  NotificationModeService,
  ProjectService,
  PromptService,
  QueryService,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as vscode from 'vscode';
import { debuggerStop } from '../../../src/commands/debuggerStop';

const toolingResponse = vi.fn<(method: string, url: URL, authorization?: string, body?: string) => Response>();

const sessionsLayer = Sessions.layer.pipe(
  Layer.provide([
    ServicesLayer,
    SfCipherLayer,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() =>
          HttpClientResponse.fromWeb(
            request,
            toolingResponse(
              request.method,
              url,
              request.headers.authorization,
              request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : undefined
            )
          )
        )
      )
    )
  ])
);

const SessionPageSchema = QueryEnvelope(Schema.Struct({ Id: Schema.String }));
type QueryResult = typeof SessionPageSchema.Encoded;

const getProgressLocation = vi.fn(() => Effect.succeed(15 /* vscode.ProgressLocation.Notification */));
const showSuccessNotification = vi.fn(() => Effect.void);
const notificationMode = {
  getProgressLocation,
  showSuccessNotification
} as unknown as NotificationModeService['Service'];

// Fake jsforce Connection: `tooling.query` and `tooling.sobject(...).update` are spies.
const makeConnection = (
  queryImpl: () => Promise<QueryResult> = () => Promise.reject(new Error('unexpected tooling.query'))
) => {
  const update = vi.fn(() => Promise.resolve({ success: true }));
  const sobject = vi.fn(() => ({ update }));
  const toolingQuery = vi.fn(queryImpl);
  return { conn: { tooling: { query: toolingQuery, sobject } }, toolingQuery, update, sobject };
};

const makeConfigService = (isvSid?: string, isvUrl?: string) => ({
  getConfigAggregator: () =>
    Effect.succeed({
      getPropertyValue: (key: string) => (key.includes('sid') ? isvSid : key.includes('url') ? isvUrl : undefined)
    })
});

const query = vi.fn();
const getConnection = vi.fn((conn: ToolingConnection | undefined) => Effect.succeed(conn));

type ToolingConnection = ReturnType<typeof makeConnection>['conn'];

// Provide the real effectExtUtils.ExtensionProviderService tag with a mock services api.
const providerLayer = (
  conn: ToolingConnection | undefined,
  queryImpl: () => Promise<QueryResult>,
  isvSid?: string,
  isvUrl?: string
) =>
  Layer.mergeAll(
    sessionsLayer,
    Layer.succeed(effectExtUtils.ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: {
          services: {
            ProjectService,
            ConfigService,
            ConnectionService,
            PromptService,
            NotificationModeService,
            QueryService
          }
        }
      } as unknown as SalesforceVSCodeServicesApiV2)
    } as unknown as effectExtUtils.ExtensionProviderService['Service']),
    Layer.succeed(ProjectService, { getSfProject: () => Effect.void } as unknown as ProjectService['Service']),
    Layer.succeed(ConfigService, makeConfigService(isvSid, isvUrl) as unknown as ConfigService['Service']),
    Layer.succeed(ConnectionService, {
      getConnection: () => getConnection(conn)
    } as unknown as ConnectionService['Service']),
    Layer.succeed(PromptService, {
      // withProgress is a pipeable operator; the mock passes the wrapped effect through unchanged.
      withProgress:
        () =>
        <A, E, R>(self: Effect.Effect<A, E, R>) =>
          self
    } as unknown as PromptService['Service']),
    Layer.succeed(QueryService, {
      query: (options: { soql: string; tooling: boolean }) =>
        Effect.tryPromise({
          try: () => {
            query(options);
            return queryImpl();
          },
          catch: (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
        }).pipe(
          Effect.map(result => ({
            totalSize: result.records.length,
            records: Stream.fromIterable(result.records)
          }))
        )
    } as unknown as QueryService['Service']),
    Layer.succeed(NotificationModeService, notificationMode)
  );

// providerLayer satisfies ConnectionService/ChannelService at runtime, but the api's typed accessors re-add
// them to the effect's R channel; cast R away since the layer fully provides them.
const run = (
  conn: ToolingConnection | undefined,
  queryImpl: () => Promise<QueryResult>,
  isvSid?: string,
  isvUrl?: string
) =>
  Effect.runPromise(
    debuggerStop().pipe(Effect.provide(providerLayer(conn, queryImpl, isvSid, isvUrl))) as Effect.Effect<
      void,
      unknown,
      never
    >
  );

const runFlipped = (
  conn: ToolingConnection | undefined,
  queryImpl: () => Promise<QueryResult>,
  isvSid?: string,
  isvUrl?: string
) =>
  Effect.runPromise(
    debuggerStop().pipe(Effect.provide(providerLayer(conn, queryImpl, isvSid, isvUrl)), Effect.flip) as Effect.Effect<
      unknown,
      never,
      never
    >
  );

describe('debuggerStop', () => {
  beforeEach(() => {
    query.mockClear();
    getConnection.mockClear();
    (vscode.window.showInformationMessage as VitestMock) = vi.fn();
    getProgressLocation.mockReturnValue(Effect.succeed(15 /* vscode.ProgressLocation.Notification */));
    showSuccessNotification.mockReturnValue(Effect.void);
  });

  it('shows "none found" and does NOT update when the query returns 0 records', async () => {
    const { conn, toolingQuery, update } = makeConnection();
    await run(conn, () => Promise.resolve({ done: true, totalSize: 0, records: [] }));
    expect(query).toHaveBeenCalledWith({
      soql: "SELECT Id FROM ApexDebuggerSession WHERE Status = 'Active' LIMIT 1",
      tooling: true
    });
    expect(toolingQuery).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(showSuccessNotification).toHaveBeenCalledWith(
      'SFDX: Stop Apex Debugger Session',
      'No Apex Debugger session found.',
      false
    );
  });

  it('detaches the session and shows the success toast when the query returns a record', async () => {
    const { conn, toolingQuery, sobject, update } = makeConnection();
    await run(conn, () => Promise.resolve({ done: true, totalSize: 1, records: [{ Id: '07aXX0000000001' }] }));
    expect(toolingQuery).not.toHaveBeenCalled();
    expect(sobject).toHaveBeenCalledWith('ApexDebuggerSession');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ Id: '07aXX0000000001', Status: 'Detach' });
    expect(showSuccessNotification).toHaveBeenCalledWith(
      'SFDX: Stop Apex Debugger Session',
      'Apex Debugger session stopped.',
      false
    );
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalledWith('Apex Debugger session stopped.');
  });

  it('surfaces the query rejection (not swallowed) when the query rejects', async () => {
    const { conn, update } = makeConnection();
    const error = await runFlipped(conn, () => Promise.reject(new Error('boom')));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('boom');
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects an invalid ISV query page before updating a session', async () => {
    const invalidPage = { done: false, totalSize: 1, records: [{ Id: '07aXX0000000002' }] };
    expect(Schema.is(SessionPageSchema)(invalidPage)).toBe(false);
    toolingResponse.mockImplementation(() => Response.json(invalidPage));

    const error = await runFlipped(
      undefined,
      () => Promise.reject(new Error('QueryService should not be used for ISV')),
      'fakeSessionId',
      'https://na1.salesforce.com'
    );

    expect(error).toMatchObject({ _tag: 'DebuggerSessionQueryError' });
    expect(toolingResponse.mock.calls.map(([method]) => method)).not.toContain('PATCH');
  });

  it('builds an ISV connection from org-isv-debugger-sid/url when present instead of using target-org', async () => {
    toolingResponse
      .mockImplementationOnce(() => Response.json([{ label: 'Winter', url: '/services/data/v67.0', version: '67.0' }]))
      .mockImplementationOnce(() => Response.json({ done: true, totalSize: 1, records: [{ Id: '07aXX0000000002' }] }))
      .mockImplementationOnce(() => new Response(null, { status: 204 }));

    await run(
      undefined,
      () => Promise.reject(new Error('QueryService should not be used for ISV')),
      'fakeSessionId',
      'https://na1.salesforce.com'
    );

    expect(query).not.toHaveBeenCalled();
    expect(getConnection).not.toHaveBeenCalled();
    const [, [queryMethod, queryUrl, queryAuth], [patchMethod, patchUrl, patchAuth, patchBody]] =
      toolingResponse.mock.calls;
    expect(queryMethod).toBe('GET');
    expect(queryUrl.origin + queryUrl.pathname).toBe('https://na1.salesforce.com/services/data/v67.0/tooling/query');
    expect(queryUrl.searchParams.get('q')).toBe("SELECT Id FROM ApexDebuggerSession WHERE Status = 'Active' LIMIT 1");
    expect(queryAuth).toBe('Bearer fakeSessionId');
    expect(patchMethod).toBe('PATCH');
    expect(patchUrl.href).toBe(
      'https://na1.salesforce.com/services/data/v67.0/tooling/sobjects/ApexDebuggerSession/07aXX0000000002'
    );
    expect(patchAuth).toBe('Bearer fakeSessionId');
    expect(patchBody).toBe(JSON.stringify({ Status: 'Detach' }));
    expect(showSuccessNotification).toHaveBeenCalledWith(
      'SFDX: Stop Apex Debugger Session',
      'Apex Debugger session stopped.',
      false
    );
  });
});
