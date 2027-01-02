/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
// This is only done in tests because we are mocking things

import { vi, type Mock, type MockInstance as VitestMockInstance } from 'vitest';
import { SalesforceId } from '@salesforce/effect-schemas/branded';
import { type LineBreakpointInfo } from '@salesforce/salesforcedx-utils';
import { SfCipher, SfdxHome } from '@salesforce/sf-core';
import * as SfCoreNode from '@salesforce/sf-core/node';
import { type OutputEvent, Source, StackFrame, type StoppedEvent, type ThreadEvent } from '@vscode/debugadapter';
import { type DebugProtocol } from '@vscode/debugprotocol';
import * as Effect from 'effect/Effect';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientResponse from 'effect/http/HttpClientResponse';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { URI } from 'vscode-uri';
import {
  ApexDebugStackFrameInfo,
  ApexVariable,
  ApexVariableKind,
  type LaunchRequestArguments,
  type SetExceptionBreakpointsArguments
} from '../../../src/adapter/apexDebug';
import { type LineBreakpointsInTyperef } from '../../../src/breakpoints/lineBreakpoint';
import { RunCommand } from '../../../src/commands/runCommand';
import { StateCommand } from '../../../src/commands/stateCommand';
import { StepIntoCommand, StepOutCommand, StepOverCommand } from '../../../src/commands/stepCommands';
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_IDLE_WARN1_MS,
  DEFAULT_IDLE_WARN2_MS,
  DEFAULT_IDLE_WARN3_MS,
  EXCEPTION_BREAKPOINT_BREAK_MODE_ALWAYS,
  EXCEPTION_BREAKPOINT_BREAK_MODE_NEVER,
  EXCEPTION_BREAKPOINT_REQUEST,
  HOTSWAP_REQUEST,
  LIST_EXCEPTION_BREAKPOINTS_REQUEST,
  SALESFORCE_EXCEPTION_PREFIX,
  SF_CONFIG_ISV_DEBUGGER_SID,
  SF_CONFIG_ISV_DEBUGGER_URL,
  SHOW_MESSAGE_EVENT,
  TRIGGER_EXCEPTION_PREFIX
} from '../../../src/constants';
import { BreakpointService } from '../../../src/core/breakpointService';
import { debuggerConfigLayer, getIsvDebuggerCredentials } from '../../../src/core/debuggerConfig';
import { type DebuggerMessage } from '../../../src/core/debuggerEvent';
import { SessionService } from '../../../src/core/sessionService';
import { StreamingService } from '../../../src/core/streamingService';
import * as toolingBreakpoints from '../../../src/core/toolingBreakpoints';
import { toolingHttpLayer } from '../../../src/core/toolingHttpLayer';
import { type VscodeDebuggerMessage, VscodeDebuggerMessageType } from '../../../src/vscodeDebuggerMessage';
import { type WorkspaceSettings } from '../../../src/workspaceSettings';
import { nls } from '../../../src/messages';
import * as debuggerRequests from '../../../src/requestService/requestService';
import { ApexDebugForTest } from './apexDebugForTest';
import { DummyContainer, newStringValue } from './apexDebugVariablesHandling.test';

type StreamingEvent = DebuggerMessage['event'];
vi.mock('../../../src/core/toolingHttpLayer', () => ({ toolingHttpLayer: vi.fn() }));
const testHome = vi.hoisted(async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const path = await import('node:path');
  const { tmpdir } = await import('node:os');
  return mkdtemp(path.join(tmpdir(), 'debugger-home-'));
});
vi.mock('@salesforce/sf-core/node', async importOriginal => {
  const actual = await importOriginal<typeof SfCoreNode>();
  const sf = await import('@salesforce/sf-core');
  const { layerSecureRandom } = await import('@effect/platform-node/NodeCrypto');
  const path = await import('node:path');
  const layers = await import('effect/Layer');
  const home = await testHome;
  const sfdxHome = sf.SfdxHomeLayer(path.join(home, '.sfdx'));
  const fsLayers = [
    actual.ServicesLayer,
    actual.FileLockLayer.pipe(layers.provide(actual.ServicesLayer)),
    sfdxHome
  ] as const;
  return {
    ...actual,
    SfHomeLayer: sf.SfHomeLayer(path.join(home, '.sf')),
    SfdxHomeLayer: sfdxHome,
    AliasesLayer: sf.Aliases.layer.pipe(layers.provide([...fsLayers, actual.DirectoryWatchLayer])),
    SandboxAffiliationsLayer: sf.SandboxAffiliations.layer.pipe(
      layers.provide([...fsLayers, actual.DirectoryWatchLayer])
    ),
    SfCipherLayer: sf.SfCipher.layerNoDeps.pipe(
      layers.provide([
        actual.AesGcmLayer,
        layerSecureRandom,
        sf.Keychain.layerGenericFile.pipe(layers.provide([...fsLayers, layerSecureRandom]))
      ])
    )
  };
});

vi.setConfig({ testTimeout: 30_000 });

describe('Interactive debugger adapter - unit', () => {
  let adapter: ApexDebugForTest;
  let project: string;
  let projectConfig: string;
  const writeJson = (file: string, data: object) => writeFile(file, JSON.stringify(data));
  const encrypt = (field: string, plaintext: string) =>
    SfCipher.use(cipher => cipher.encrypt({ field, plaintext })).pipe(
      Effect.provide(SfCoreNode.SfCipherLayer),
      Effect.runPromise
    );
  const writeAuth = async (authFolder: string, username: string, instanceUrl: string, accessToken: string) =>
    writeJson(join(authFolder, `${username}.json`), {
      username,
      orgId: '00D000000000001',
      instanceUrl,
      instanceApiVersion: '67.0',
      accessToken: await encrypt('accessToken', accessToken)
    });
  const sessionId = SalesforceId.make('07a000000000001');
  const toolingResponse = vi.fn<(method: string, url: string, body?: string, authorization?: string) => Response>();
  const apiVersions = () => Response.json([{ label: 'Winter', url: '/services/data/v67.0', version: '67.0' }]);
  const initializedResponse = {
    success: true,
    type: 'response',
    body: {
      supportsCompletionsRequest: false,
      supportsConditionalBreakpoints: false,
      supportsDelayedStackTraceLoading: false,
      supportsEvaluateForHovers: false,
      supportsExceptionInfoRequest: false,
      supportsExceptionOptions: false,
      supportsFunctionBreakpoints: false,
      supportsHitConditionalBreakpoints: false,
      supportsLoadedSourcesRequest: false,
      supportsRestartFrame: false,
      supportsSetVariable: false,
      supportsStepBack: false,
      supportsStepInTargetsRequest: false
    }
  } as DebugProtocol.InitializeResponse;

  beforeAll(async () => {
    const home = await testHome;
    project = join(home, 'project');
    projectConfig = join(project, '.sf', 'config.json');
    const authFolder = join(home, '.sfdx');
    if (SfdxHome.pipe(Effect.provide(SfCoreNode.SfdxHomeLayer), Effect.runSync) !== authFolder) {
      throw new Error('Refusing to write fixtures without an isolated sf-core home directory');
    }
    vi.stubEnv('SF_TARGET_ORG', undefined);
    vi.stubEnv('SFDX_DEFAULTUSERNAME', undefined);
    await Promise.all([
      mkdir(authFolder, { recursive: true }),
      mkdir(join(project, '.sf'), { recursive: true }),
      mkdir(join(home, '.sf'), { recursive: true })
    ]);
    await writeAuth(authFolder, 'test@example.com', 'https://test.salesforce.com', 'test-token');
    await writeAuth(authFolder, 'proxy@example.com', 'https://na15.salesforce.com', '00DxxFaK3T0ken');
    await writeJson(join(authFolder, 'alias.json'), { orgs: { 'test-org': 'test@example.com' } });
    await writeJson(join(home, '.sf', 'config.json'), { 'target-org': 'proxy@example.com' });
  });

  beforeEach(async () => {
    vi.stubEnv('SF_ORG_ISV_DEBUGGER_SID', undefined);
    vi.stubEnv('SF_ORG_ISV_DEBUGGER_URL', undefined);
    await writeJson(projectConfig, { 'target-org': 'test-org' });
    adapter = new ApexDebugForTest();
    toolingResponse.mockReset().mockImplementation(apiVersions);
    vi.mocked(toolingHttpLayer).mockReturnValue(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.sync(() =>
            HttpClientResponse.fromWeb(
              request,
              toolingResponse(
                request.method,
                url.href,
                request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : undefined,
                request.headers.authorization
              )
            )
          )
        )
      )
    );
  });

  afterEach(() => {
    adapter?.clearIdleTimers();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(await testHome, { recursive: true, force: true });
  });

  describe('ISV debugger credentials', () => {
    const diskToken = 'disk-isv-token';
    const diskUrl = 'https://disk-isv.example.com';
    const readCredentials = () =>
      getIsvDebuggerCredentials().pipe(
        Effect.provide([debuggerConfigLayer(project), SfCoreNode.SfCipherLayer]),
        Effect.runPromise
      );

    it.each([
      { source: 'disk', token: diskToken, url: diskUrl },
      { source: 'environment', token: 'env-isv-token', url: 'https://env-isv.example.com' }
    ])('redacts the session ID from $source', async ({ source, token, url }) => {
      await writeJson(projectConfig, {
        [SF_CONFIG_ISV_DEBUGGER_SID]: await encrypt(SF_CONFIG_ISV_DEBUGGER_SID, diskToken),
        [SF_CONFIG_ISV_DEBUGGER_URL]: diskUrl
      });
      if (source === 'environment') {
        vi.stubEnv('SF_ORG_ISV_DEBUGGER_SID', token);
        vi.stubEnv('SF_ORG_ISV_DEBUGGER_URL', url);
      }

      const credentials = Option.getOrUndefined(await readCredentials());

      expect(credentials?.instanceUrl).toBe(url);
      expect(credentials?.accessToken.pipe(Redacted.value)).toBe(token);
      expect(JSON.stringify(credentials)).not.toContain(token);
      expect(inspect(credentials)).not.toContain(token);
    });

    it.each([{ [SF_CONFIG_ISV_DEBUGGER_SID]: 'unused-ciphertext' }, { [SF_CONFIG_ISV_DEBUGGER_URL]: diskUrl }])(
      'returns no credentials when only %j is configured',
      async config => {
        await writeJson(projectConfig, config);

        expect(await readCredentials()).toEqual(Option.none());
      }
    );
  });

  describe('Attach', () => {
    let response: DebugProtocol.AttachResponse;
    let args: DebugProtocol.AttachRequestArguments;

    beforeEach(() => {
      response = {
        command: '',
        success: true,
        request_seq: 0,
        seq: 0,
        type: 'response'
      };
      args = {};
    });

    it('Should not attach', () => {
      adapter.attachReq(response, args);
      const actualResp: DebugProtocol.Response = adapter.getResponse(0);
      expect(actualResp.success).toBe(false);
    });
  });

  describe('Launch', () => {
    let sessionStartSpy: VitestMockInstance;
    let sessionPrintToDebugSpy: VitestMockInstance;
    let sessionUserFilterSpy: VitestMockInstance;
    let sessionEntryFilterSpy: VitestMockInstance;
    let sessionRequestFilterSpy: VitestMockInstance;
    let resetIdleTimersSpy: VitestMockInstance;
    let args: LaunchRequestArguments;
    const lineBpInfo: LineBreakpointInfo[] = [
      {
        uri: 'classA',
        typeref: 'StaticVarsA',
        lines: [9, 10, 13]
      }
    ];

    beforeEach(() => {
      sessionUserFilterSpy = vi.spyOn(SessionService.prototype, 'withUserFilter');
      sessionEntryFilterSpy = vi.spyOn(SessionService.prototype, 'withEntryFilter');
      sessionRequestFilterSpy = vi.spyOn(SessionService.prototype, 'withRequestFilter');
      resetIdleTimersSpy = vi.spyOn(ApexDebugForTest.prototype, 'resetIdleTimer');
      args = {
        salesforceProject: project,
        userIdFilter: ['005FAKE1', '005FAKE2', '005FAKE1'],
        entryPointFilter: 'entry',
        requestTypeFilter: ['RUN_TESTS_SYNCHRONOUS', 'EXECUTE_ANONYMOUS', 'RUN_TESTS_SYNCHRONOUS'],
        workspaceSettings: {
          proxyUrl: 'http://localhost:443',
          proxyStrictSSL: false,
          proxyAuth: 'Basic 123',
          connectionTimeoutMs: 2000
        } as WorkspaceSettings,
        lineBreakpointInfo: lineBpInfo
      };
    });

    it('Should launch successfully (interactive debugger)', async () => {
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      const subscriptions = Promise.withResolvers<boolean>();
      const subscribing = Promise.withResolvers<void>();
      vi.spyOn(StreamingService.prototype, 'subscribe').mockImplementation(async () => {
        subscribing.resolve();
        return subscriptions.promise;
      });
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      const launch = adapter.launchRequest(initializedResponse, args);
      await subscribing.promise;
      expect(sessionStartSpy).not.toHaveBeenCalled();
      subscriptions.resolve(true);
      await launch;

      expect(sessionStartSpy).toHaveBeenCalledTimes(1);
      expect(adapter.getResponse(0).success).toBe(true);
      expect(adapter.getEvents()[0].event).toBe('sendMetric'); // launch Apex debugger
      expect(adapter.getEvents()[1].event).toBe('output');
      expect((adapter.getEvents()[1] as OutputEvent).body.output).toContain(
        nls.localize('session_started_text', sessionId)
      );
      expect(adapter.getEvents()[2].event).toBe('sendMetric'); // interactive debugger started successfully
      expect(adapter.getEvents()[3].event).toBe('initialized');
      expect(sessionUserFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionEntryFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionRequestFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionUserFilterSpy).toHaveBeenCalledWith('005FAKE1,005FAKE2');
      expect(sessionEntryFilterSpy).toHaveBeenCalledWith('entry');
      expect(sessionRequestFilterSpy).toHaveBeenCalledWith('RUN_TESTS_SYNCHRONOUS,EXECUTE_ANONYMOUS');
      expect(resetIdleTimersSpy).toHaveBeenCalledTimes(1);
    });

    it('Should not launch if ApexDebuggerSession object is not accessible', async () => {
      toolingResponse.mockImplementationOnce(() =>
        Response.json(
          [
            {
              errorCode: 'INVALID_TYPE_FOR_OPERATION',
              message: 'entity type cannot be inserted: Apex Debugger Session'
            }
          ],
          { status: 400 }
        )
      );
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      const disconnect = vi.spyOn(StreamingService.prototype, 'disconnect');

      await adapter.launchRequest(initializedResponse, args);

      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe(nls.localize('session_no_entity_access_text'));
      expect(adapter.getEvents()[0].event).toBe('sendMetric'); // launch Apex debugger
      expect(resetIdleTimersSpy).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalledOnce();
    });

    it('Uses one authenticated Tooling session for launch, breakpoints, and detach', async () => {
      const lineId = '07b000000000001';
      const exceptionId = '07b000000000002';
      const saved = (id: string) => () => Response.json({ id, success: true, errors: [] }, { status: 201 });
      const noContent = () => new Response(null, { status: 204 });
      toolingResponse
        .mockImplementationOnce(saved(sessionId))
        .mockImplementationOnce(saved(lineId))
        .mockImplementationOnce(saved(exceptionId))
        .mockImplementationOnce(noContent)
        .mockImplementationOnce(noContent)
        .mockImplementationOnce(noContent);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      const source = { path: 'classA' };
      const exceptionInfo = { typeref: 'System.NullPointerException', label: 'NullPointerException' };
      args.lineBreakpointInfo = [{ uri: 'file:///classA', typeref: 'StaticVarsA', lines: [9] }];
      args.entryPointFilter = "entry with an apostrophe: '";

      await adapter.launchRequest(initializedResponse, args);
      await adapter.setBreakPointsReq({} as DebugProtocol.SetBreakpointsResponse, { source, lines: [9] });
      await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, {
        exceptionInfo: { ...exceptionInfo, breakMode: 'always' }
      });
      expect(adapter.getBreakpointService().getExceptionBreakpointCache().get(exceptionInfo.typeref)).toBe(exceptionId);
      await adapter.setBreakPointsReq({} as DebugProtocol.SetBreakpointsResponse, { source, lines: [] });
      await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, {
        exceptionInfo: { ...exceptionInfo, breakMode: 'never' }
      });
      await adapter.disconnectReq({} as DebugProtocol.DisconnectResponse, {});

      expect(adapter.getResponses().map(response => response.success)).toEqual([true, true, true, true, true, true]);
      expect(adapter.getResponse(1).body.breakpoints).toEqual([{ source, line: 9, verified: true }]);
      expect(adapter.getResponse(3).body.breakpoints).toEqual([]);
      expect(adapter.getBreakpointService().getExceptionBreakpointCache().size).toBe(0);
      const toolingUrl = 'https://test.salesforce.com/services/data/v67.0/tooling/sobjects';
      const auth = 'Bearer test-token';
      expect(toolingResponse.mock.calls).toEqual([
        [
          'POST',
          `${toolingUrl}/ApexDebuggerSession`,
          JSON.stringify({
            UserIdFilter: '005FAKE1,005FAKE2',
            EntryPointFilter: args.entryPointFilter,
            RequestTypeFilter: 'RUN_TESTS_SYNCHRONOUS,EXECUTE_ANONYMOUS'
          }),
          auth
        ],
        [
          'POST',
          `${toolingUrl}/ApexDebuggerBreakpoint`,
          JSON.stringify({
            SessionId: sessionId,
            FileName: 'StaticVarsA',
            Line: 9,
            IsEnabled: true,
            Type: 'Line'
          }),
          auth
        ],
        [
          'POST',
          `${toolingUrl}/ApexDebuggerBreakpoint`,
          JSON.stringify({
            SessionId: sessionId,
            FileName: exceptionInfo.typeref,
            IsEnabled: true,
            Type: 'Exception'
          }),
          auth
        ],
        ['DELETE', `${toolingUrl}/ApexDebuggerBreakpoint/${lineId}`, undefined, auth],
        ['DELETE', `${toolingUrl}/ApexDebuggerBreakpoint/${exceptionId}`, undefined, auth],
        ['PATCH', `${toolingUrl}/ApexDebuggerSession/${sessionId}`, JSON.stringify({ Status: 'Detach' }), auth]
      ]);
    });

    it('Should not launch if streaming service errors out', async () => {
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(false);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      await adapter.launchRequest(initializedResponse, args);

      expect(sessionStartSpy).not.toHaveBeenCalled();
      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getEvents()).toHaveLength(1); // value is 1 because the Launch Apex Debugger button is clicked
      expect(resetIdleTimersSpy).not.toHaveBeenCalled();
    });

    it('Should not launch without line number mapping', async () => {
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue('' as any);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(false);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(false);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(false);

      await adapter.launchRequest(initializedResponse, args);
      expect(sessionStartSpy).not.toHaveBeenCalled();
      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe(nls.localize('session_language_server_error_text'));
      expect(adapter.getEvents()).toHaveLength(1); // value is 1 because the Launch Apex Debugger button is clicked
      expect(resetIdleTimersSpy).not.toHaveBeenCalled();
    });

    it('Should launch successfully for ISV project (ISV debugger)', async () => {
      const token = 'launch-isv-token';
      const instanceUrl = 'https://isv.example.com';
      toolingResponse
        .mockImplementationOnce(apiVersions)
        .mockImplementationOnce(() => Response.json({ id: sessionId, success: true, errors: [] }, { status: 201 }))
        .mockImplementationOnce(() => new Response(null, { status: 204 }));
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start');
      const subscribe = vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      args.connectType = 'ISV_DEBUGGER';
      await writeJson(projectConfig, {
        'target-org': 'test-org',
        [SF_CONFIG_ISV_DEBUGGER_SID]: await encrypt(SF_CONFIG_ISV_DEBUGGER_SID, token),
        [SF_CONFIG_ISV_DEBUGGER_URL]: instanceUrl
      });

      await adapter.launchRequest(initializedResponse, args);

      expect(subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ instanceUrl, accessToken: token }),
        expect.anything()
      );
      expect(toolingResponse).toHaveBeenNthCalledWith(
        2,
        'POST',
        `${instanceUrl}/services/data/v67.0/tooling/sobjects/ApexDebuggerSession`,
        expect.any(String),
        `Bearer ${token}`
      );

      expect(sessionStartSpy).toHaveBeenCalledTimes(1);
      expect(adapter.getResponse(0).success).toBe(true);
      expect(JSON.stringify(adapter.getEvents())).not.toContain(token);
      expect(adapter.getEvents()[0].event).toBe('sendMetric'); // launch Apex debugger
      expect(adapter.getEvents()[1].event).toBe('output');
      expect((adapter.getEvents()[1] as OutputEvent).body.output).toContain(
        nls.localize('session_started_text', sessionId)
      );
      expect(adapter.getEvents()[2].event).toBe('sendMetric'); // ISV debugger started successfully
      expect(adapter.getEvents()[3].event).toBe('initialized');
      expect(sessionUserFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionEntryFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionRequestFilterSpy).toHaveBeenCalledTimes(1);
      expect(sessionUserFilterSpy).toHaveBeenCalledWith('005FAKE1,005FAKE2');
      expect(sessionEntryFilterSpy).toHaveBeenCalledWith('entry');
      expect(sessionRequestFilterSpy).toHaveBeenCalledWith('RUN_TESTS_SYNCHRONOUS,EXECUTE_ANONYMOUS');
      expect(resetIdleTimersSpy).toHaveBeenCalledTimes(1);
      await adapter.disconnectReq({} as DebugProtocol.DisconnectResponse, {});
    });

    it('Should popup error message when org-isv-debugger-sid and/or org-isv-debugger-url config variables are not set (ISV debugger)', async () => {
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      args.connectType = 'ISV_DEBUGGER';

      await adapter.launchRequest(initializedResponse, args);

      expect(adapter.getRequestConfig().accessToken).toBeUndefined();
      expect(adapter.getRequestConfig().instanceUrl).toBeUndefined();
      expect(toolingResponse).not.toHaveBeenCalled();

      expect(sessionStartSpy).not.toHaveBeenCalled(); // false because the session doesn't start if the error message pops up
      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe(nls.localize('invalid_isv_project_config'));
      expect(adapter.getEvents()[0].event).toBe('sendMetric'); // launch Apex debugger
      expect(adapter.getEvents()[1].event).toBe('sendMetric'); // ISV debugger failed to launch because nonexistent config variables were set

      expect(resetIdleTimersSpy).not.toHaveBeenCalled();
    });

    // Testing an expired forceIde:// URL would require StreamingClient to invoke subscribeReject(), which is not feasible in Jest. Therefore, the test for the expired session is indistinguishable from the success case.

    // The test case for org-isv-debugger-url config variable set to the wrong value cannot be realized by Jest because Jest cannot validate whether the org-isv-debugger-sid and org-isv-debugger-url config variables are set to the correct values. Therefore, Jest cannot distinguish this case from the case where ISV Debugger starts successfully.

    it('Should configure tracing with boolean', async () => {
      sessionPrintToDebugSpy = vi.spyOn(ApexDebugForTest.prototype, 'printToDebugConsole').mockImplementation(() => {});
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      // given
      args.trace = true;
      await adapter.launchRequest(initializedResponse, args);
      sessionPrintToDebugSpy.mockClear();

      // when
      adapter.log('variables', 'message');

      // then
      expect(sessionPrintToDebugSpy).toHaveBeenCalledTimes(1);
    });

    it('Should not do any tracing by default', async () => {
      sessionPrintToDebugSpy = vi.spyOn(ApexDebugForTest.prototype, 'printToDebugConsole').mockImplementation(() => {});
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      // given
      await adapter.launchRequest(initializedResponse, args);
      sessionPrintToDebugSpy.mockClear();

      // when
      adapter.log('variables', 'message');

      // then
      expect(sessionPrintToDebugSpy).toHaveBeenCalledTimes(0);
    });

    it('Should configure tracing for specific category only', async () => {
      sessionPrintToDebugSpy = vi.spyOn(ApexDebugForTest.prototype, 'printToDebugConsole').mockImplementation(() => {});
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      // given
      args.trace = 'variables, launch, protocol';
      await adapter.launchRequest(initializedResponse, args);
      sessionPrintToDebugSpy.mockClear();

      // when
      adapter.log('variables', 'message');
      adapter.log('launch', 'message');
      adapter.log('protocol', 'message');

      // then
      expect(sessionPrintToDebugSpy).toHaveBeenCalledTimes(3);
    });

    it('Should configure tracing for all categories', async () => {
      sessionPrintToDebugSpy = vi.spyOn(ApexDebugForTest.prototype, 'printToDebugConsole').mockImplementation(() => {});
      sessionStartSpy = vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      // given
      args.trace = 'all';
      await adapter.launchRequest(initializedResponse, args);
      sessionPrintToDebugSpy.mockClear();

      // when
      adapter.log('variables', 'message');
      adapter.log('launch', 'message');
      adapter.log('protocol', 'message');

      // then
      expect(sessionPrintToDebugSpy).toHaveBeenCalledTimes(3);
    });

    it('passes empty strings for omitted and empty launch filters', async () => {
      vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);
      delete args.userIdFilter;
      args.requestTypeFilter = [];

      await adapter.launchRequest(initializedResponse, args);

      expect(sessionUserFilterSpy).toHaveBeenCalledWith('');
      expect(sessionRequestFilterSpy).toHaveBeenCalledWith('');
    });
  });

  describe('Workspace settings', () => {
    let args: LaunchRequestArguments;
    const lineBpInfo: LineBreakpointInfo[] = [
      {
        uri: 'classA',
        typeref: 'StaticVarsA',
        lines: [9, 10, 13]
      }
    ];

    it('Should save proxy settings', async () => {
      await writeJson(projectConfig, {});
      vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
      vi.spyOn(BreakpointService.prototype, 'hasLineNumberMapping').mockReturnValue(true);

      args = {
        salesforceProject: project,
        workspaceSettings: {
          proxyUrl: 'http://localhost:443',
          proxyStrictSSL: false,
          proxyAuth: 'Basic 123'
        } as WorkspaceSettings,
        lineBreakpointInfo: lineBpInfo
      };

      await adapter.launchRequest(initializedResponse, args);

      const requestConfig = adapter.getRequestConfig();
      expect(requestConfig.proxyUrl).toBe('http://localhost:443');
      expect(requestConfig.proxyStrictSSL).toBe(false);
      expect(requestConfig.proxyAuthorization).toBe('Basic 123');
      expect(requestConfig.connectionTimeoutMs).toBeUndefined();
      expect(requestConfig.instanceUrl).toBe('https://na15.salesforce.com');
      expect(requestConfig.accessToken).toBe('00DxxFaK3T0ken');
      expect(toolingHttpLayer).toHaveBeenCalledWith('http://localhost:443');
    });

    it('Should save connection settings', async () => {
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(false);
      args = {
        salesforceProject: project,
        workspaceSettings: {
          connectionTimeoutMs: 60_000
        } as WorkspaceSettings,
        lineBreakpointInfo: lineBpInfo
      };

      await adapter.launchRequest(initializedResponse, args);

      const requestConfig = adapter.getRequestConfig();
      expect(requestConfig.proxyUrl).toBeUndefined();
      expect(requestConfig.proxyStrictSSL).toBeUndefined();
      expect(requestConfig.proxyAuthorization).toBeUndefined();
      expect(requestConfig.connectionTimeoutMs).toBe(60_000);
    }, 60_000);
  });

  describe('Line breakpoint info', () => {
    let args: LaunchRequestArguments;
    let setValidLinesSpy: VitestMockInstance;

    beforeEach(() => {
      adapter.initializeReq(initializedResponse, {} as DebugProtocol.InitializeRequestArguments);
      setValidLinesSpy = vi.spyOn(BreakpointService.prototype, 'setValidLines');
      vi.spyOn(SessionService.prototype, 'start').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(StreamingService.prototype, 'subscribe').mockResolvedValue(true);
    });

    it('Should not save line number mapping', async () => {
      args = {
        salesforceProject: project,
        workspaceSettings: {
          proxyUrl: 'http://localhost:443',
          proxyStrictSSL: false,
          proxyAuth: 'Basic 123'
        } as WorkspaceSettings
      };

      await adapter.launchRequest(initializedResponse, args);

      expect(setValidLinesSpy).not.toHaveBeenCalled();
      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe(nls.localize('session_language_server_error_text'));
    });

    it('Should save line number mapping', async () => {
      const info: LineBreakpointInfo[] = [
        { uri: 'file:///foo.cls', typeref: 'foo', lines: [1, 2, 3] },
        { uri: 'file:///foo.cls', typeref: 'foo$inner', lines: [4, 5, 6] },
        { uri: 'file:///bar.cls', typeref: 'bar', lines: [1, 2, 3] },
        { uri: 'file:///bar.cls', typeref: 'bar$inner', lines: [4, 5, 6] }
      ];
      const expectedLineNumberMapping: Map<string, LineBreakpointsInTyperef[]> = new Map();
      const expectedTyperefMapping: Map<string, string> = new Map();
      expectedLineNumberMapping.set('file:///foo.cls', [
        { typeref: 'foo', lines: [1, 2, 3] },
        { typeref: 'foo$inner', lines: [4, 5, 6] }
      ]);
      expectedLineNumberMapping.set('file:///bar.cls', [
        { typeref: 'bar', lines: [1, 2, 3] },
        { typeref: 'bar$inner', lines: [4, 5, 6] }
      ]);
      expectedTyperefMapping.set('foo', 'file:///foo.cls');
      expectedTyperefMapping.set('foo$inner', 'file:///foo.cls');
      expectedTyperefMapping.set('bar', 'file:///bar.cls');
      expectedTyperefMapping.set('bar$inner', 'file:///bar.cls');

      args.lineBreakpointInfo = info;
      await adapter.launchRequest(initializedResponse, args);

      expect(setValidLinesSpy).toHaveBeenCalledTimes(1);
      expect(setValidLinesSpy).toHaveBeenCalledWith(expectedLineNumberMapping, expectedTyperefMapping);
      expect(adapter.getResponse(0)).toEqual(initializedResponse);
      expect(adapter.getResponse(1).success).toBe(true);
    });
  });

  describe('Idle session', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('Should clear idle timers', async () => {
      adapter.resetIdleTimer();

      adapter.clearIdleTimers();
      await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_TIMEOUT_MS);

      expect(adapter.getIdleTimers()).toHaveLength(0);
      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('Should create idle timers', async () => {
      adapter.resetIdleTimer();

      await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_WARN1_MS);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain(
        nls.localize(
          'idle_warn_text',
          DEFAULT_IDLE_WARN1_MS / 60_000,
          (DEFAULT_IDLE_TIMEOUT_MS - DEFAULT_IDLE_WARN1_MS) / 60_000
        )
      );

      await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_WARN2_MS - DEFAULT_IDLE_WARN1_MS);
      expect(adapter.getEvents()[1].event).toBe('output');
      expect((adapter.getEvents()[1] as OutputEvent).body.output).toContain(
        nls.localize(
          'idle_warn_text',
          DEFAULT_IDLE_WARN2_MS / 60_000,
          (DEFAULT_IDLE_TIMEOUT_MS - DEFAULT_IDLE_WARN2_MS) / 60_000
        )
      );

      await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_WARN3_MS - DEFAULT_IDLE_WARN2_MS);
      expect(adapter.getEvents()[2].event).toBe('output');
      expect((adapter.getEvents()[2] as OutputEvent).body.output).toContain(
        nls.localize(
          'idle_warn_text',
          DEFAULT_IDLE_WARN3_MS / 60_000,
          (DEFAULT_IDLE_TIMEOUT_MS - DEFAULT_IDLE_WARN3_MS) / 60_000
        )
      );

      await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_TIMEOUT_MS - DEFAULT_IDLE_WARN3_MS);
      expect(adapter.getEvents()[3].event).toBe('output');
      expect((adapter.getEvents()[3] as OutputEvent).body.output).toContain(
        nls.localize('idle_terminated_text', DEFAULT_IDLE_TIMEOUT_MS / 60_000)
      );
      expect(adapter.getEvents()[4].event).toBe('terminated');
    });
  });

  describe('Disconnect', () => {
    let sessionStopSpy: VitestMockInstance;
    let streamingDisconnectSpy: VitestMockInstance;
    let clearIdleTimersSpy: VitestMockInstance;
    let response: DebugProtocol.DisconnectResponse;
    let args: DebugProtocol.DisconnectArguments;

    beforeEach(() => {
      streamingDisconnectSpy = vi.spyOn(StreamingService.prototype, 'disconnect').mockResolvedValue(undefined);
      clearIdleTimersSpy = vi.spyOn(ApexDebugForTest.prototype, 'clearIdleTimers');
      response = {
        command: '',
        success: true,
        request_seq: 0,
        seq: 0,
        type: 'response'
      };
      args = {};
    });

    it('Should not use session service if not connected', async () => {
      vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(undefined);

      await adapter.disconnectReq(response, args);

      expect(adapter.getResponse(0)).toEqual(response);
      expect(streamingDisconnectSpy).toHaveBeenCalledTimes(1);
      expect(clearIdleTimersSpy).toHaveBeenCalledTimes(1);
    });

    it('Closes streaming on adapter shutdown', async () => {
      adapter.setRunAsServer(true);
      await adapter.shutdown();
      expect(streamingDisconnectSpy).toHaveBeenCalledOnce();
    });

    it('Should try to disconnect and stop', async () => {
      sessionStopSpy = vi.spyOn(SessionService.prototype, 'stop').mockResolvedValue(sessionId);
      vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(sessionId);

      await adapter.disconnectReq(response, args);

      expect(sessionStopSpy).toHaveBeenCalledTimes(1);
      expect(adapter.getResponse(0)).toEqual(response);
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain(
        nls.localize('session_terminated_text', sessionId)
      );
      expect(streamingDisconnectSpy).toHaveBeenCalledTimes(1);
      expect(clearIdleTimersSpy).toHaveBeenCalledTimes(1);
    });

    it('Should try to disconnect and not stop', async () => {
      sessionStopSpy = vi
        .spyOn(SessionService.prototype, 'stop')
        .mockRejectedValue(Object.assign(new Error('There was an error'), { actions: ['Try again'] }));
      vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(sessionId);

      await adapter.disconnectReq(response, args);

      expect(sessionStopSpy).toHaveBeenCalledTimes(1);
      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe('There was an error');
      expect(adapter.getEvents()[0].event).toBe('output');
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain('Try again');
      expect(streamingDisconnectSpy).toHaveBeenCalledTimes(1);
      expect(clearIdleTimersSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Line breakpoint request', () => {
    let breakpointReconcileSpy: VitestMockInstance;
    let breakpointGetSpy: VitestMockInstance;
    let breakpointGetTyperefSpy: VitestMockInstance;
    let breakpointCreateSpy: VitestMockInstance;
    let breakpointCacheSpy: VitestMockInstance;

    beforeEach(() => {
      breakpointGetSpy = vi.spyOn(BreakpointService.prototype, 'getBreakpointsFor');
      breakpointGetTyperefSpy = vi.spyOn(BreakpointService.prototype, 'getTyperefFor');
      breakpointCreateSpy = vi.spyOn(toolingBreakpoints, 'createLineBreakpoint');
      breakpointCacheSpy = vi.spyOn(BreakpointService.prototype, 'cacheLineBreakpoint');
      vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(sessionId);
    });

    it('Should create breakpoint', async () => {
      const bpLines = [1, 2];
      breakpointReconcileSpy = vi
        .spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
        .mockReturnValue(Effect.succeed(new Set([1])));

      await adapter.setBreakPointsReq({} as DebugProtocol.SetBreakpointsResponse, {
        source: {
          path: 'foo.cls'
        },
        lines: bpLines
      });

      expect(breakpointReconcileSpy).toHaveBeenCalledTimes(1);
      expect(breakpointReconcileSpy.mock.calls[0].slice(1)).toEqual(['file:///foo.cls', sessionId, bpLines]);
      expect(breakpointGetSpy).not.toHaveBeenCalled();
      expect(breakpointGetTyperefSpy).not.toHaveBeenCalled();
      expect(breakpointCreateSpy).not.toHaveBeenCalled();
      expect(breakpointCacheSpy).not.toHaveBeenCalled();

      const expectedResp = {
        success: true,
        body: {
          breakpoints: [
            {
              verified: true,
              source: {
                path: 'foo.cls'
              },
              line: 1
            },
            {
              verified: false,
              source: {
                path: 'foo.cls'
              },
              line: 2
            }
          ]
        }
      } as DebugProtocol.SetBreakpointsResponse;
      expect(adapter.getResponse(0)).toEqual(expectedResp);
    });

    describe('Concurrent requests', () => {
      const setBreakpoint = async (path: string, line: number) => {
        const response = {} as DebugProtocol.SetBreakpointsResponse;
        await adapter.setBreakPointsReq(response, { source: { path }, lines: [line] });
        return response.body.breakpoints;
      };

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('serializes requests for the same normalized file URI through the cache update', async () => {
        const firstId = SalesforceId.make('07b000000000001');
        const secondId = SalesforceId.make('07b000000000002');
        const firstCreate = Promise.withResolvers<typeof firstId>();
        const deleteBreakpoint = vi
          .spyOn(toolingBreakpoints, 'deleteBreakpoint')
          .mockReturnValue(Effect.succeed(firstId));
        breakpointCreateSpy
          .mockReturnValueOnce(Effect.promise(() => firstCreate.promise))
          .mockReturnValueOnce(Effect.succeed(secondId));
        adapter
          .getBreakpointService()
          .setValidLines(new Map([['file:///foo.cls', [{ typeref: 'foo', lines: [1, 2] }]]]), new Map());

        const first = setBreakpoint('/foo.cls', 1);
        const second = setBreakpoint('/classes/../foo.cls', 2);
        await vi.advanceTimersByTimeAsync(0);
        expect(breakpointCreateSpy).toHaveBeenCalledTimes(1);
        expect(deleteBreakpoint).not.toHaveBeenCalled();

        firstCreate.resolve(firstId);
        await vi.advanceTimersByTimeAsync(1);
        expect(adapter.getResponses()).toHaveLength(2);
        const [firstBreakpoints, secondBreakpoints] = await Promise.all([first, second]);
        expect(firstBreakpoints).toMatchObject([{ line: 1, verified: true }]);
        expect(secondBreakpoints).toMatchObject([{ line: 2, verified: true }]);
        expect(deleteBreakpoint.mock.calls.map(([, id]) => id)).toEqual([firstId]);
        expect(adapter.getBreakpointService().getLineBreakpointCache().get('file:///foo.cls')).toEqual([
          { line: 2, breakpointId: secondId }
        ]);
      });

      it('processes a different file while the first file is still updating', async () => {
        const firstResult = Promise.withResolvers<Set<number>>();
        vi.spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
          .mockReturnValueOnce(Effect.promise(() => firstResult.promise))
          .mockReturnValueOnce(Effect.succeed(new Set([2])));

        const first = setBreakpoint('/foo.cls', 1);
        const second = setBreakpoint('/bar.cls', 2);
        await vi.advanceTimersByTimeAsync(0);
        expect(adapter.getResponses()).toHaveLength(1);
        expect(await second).toMatchObject([{ line: 2, verified: true }]);

        firstResult.resolve(new Set([1]));
        expect(await first).toMatchObject([{ line: 1, verified: true }]);
      });

      it('times out only the waiter after 10 seconds and never runs its update', async () => {
        const firstResult = Promise.withResolvers<Set<number>>();
        const reconcile = vi
          .spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
          .mockReturnValueOnce(Effect.promise(() => firstResult.promise))
          .mockReturnValue(Effect.succeed(new Set([3])));

        const first = setBreakpoint('/foo.cls', 1);
        const waiter = setBreakpoint('/foo.cls', 2);
        await vi.advanceTimersByTimeAsync(9999);
        expect(adapter.getResponses()).toHaveLength(0);

        await vi.advanceTimersByTimeAsync(1);
        expect(adapter.getResponses()).toHaveLength(1);
        expect(await waiter).toMatchObject([{ line: 2, verified: false }]);
        expect(reconcile).toHaveBeenCalledTimes(1);

        firstResult.resolve(new Set([1]));
        expect(await first).toMatchObject([{ line: 1, verified: true }]);
        const next = setBreakpoint('/foo.cls', 3);
        await vi.advanceTimersByTimeAsync(0);
        expect(reconcile.mock.calls.map(([, , , lines]) => lines)).toEqual([[1], [3]]);
        expect(await next).toMatchObject([{ line: 3, verified: true }]);
      });

      it('releases the permit to a queued request after a failed update', async () => {
        const firstResult = Promise.withResolvers<Set<number>>();
        const reconcile = vi
          .spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
          .mockReturnValueOnce(Effect.promise(() => firstResult.promise))
          .mockReturnValueOnce(Effect.succeed(new Set([2])));

        const first = setBreakpoint('/foo.cls', 1);
        const second = setBreakpoint('/foo.cls', 2);
        await vi.advanceTimersByTimeAsync(0);
        expect(reconcile).toHaveBeenCalledTimes(1);

        firstResult.reject(new Error('Update failed'));
        await vi.advanceTimersByTimeAsync(1);
        expect(adapter.getResponses()).toHaveLength(2);
        const [firstBreakpoints, secondBreakpoints] = await Promise.all([first, second]);
        expect(firstBreakpoints).toMatchObject([{ line: 1, verified: false }]);
        expect(secondBreakpoints).toMatchObject([{ line: 2, verified: true }]);
      });
    });

    it('Should not create breakpoint without source argument', async () => {
      const bpLines = [1, 2];
      breakpointReconcileSpy = vi
        .spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
        .mockReturnValue(Effect.succeed(new Set(bpLines)));

      await adapter.setBreakPointsReq({} as DebugProtocol.SetBreakpointsResponse, {
        source: {
          path: undefined
        },
        lines: bpLines
      });

      expect(breakpointReconcileSpy).not.toHaveBeenCalled();
      expect(breakpointGetTyperefSpy).not.toHaveBeenCalled();
      expect(breakpointCreateSpy).not.toHaveBeenCalled();
      expect(breakpointCacheSpy).not.toHaveBeenCalled();

      const expectedResp = {
        success: true
      } as DebugProtocol.SetBreakpointsResponse;
      expect(adapter.getResponse(0)).toEqual(expectedResp);
    });

    it('Should not create breakpoint without lines argument', async () => {
      const bpLines = [1, 2];
      breakpointReconcileSpy = vi
        .spyOn(BreakpointService.prototype, 'reconcileLineBreakpoints')
        .mockReturnValue(Effect.succeed(new Set(bpLines)));

      await adapter.setBreakPointsReq({} as DebugProtocol.SetBreakpointsResponse, {
        source: {
          path: 'foo.cls'
        },
        lines: undefined
      });

      expect(breakpointReconcileSpy).not.toHaveBeenCalled();
      expect(breakpointGetTyperefSpy).not.toHaveBeenCalled();
      expect(breakpointCreateSpy).not.toHaveBeenCalled();
      expect(breakpointCacheSpy).not.toHaveBeenCalled();

      const expectedResp = {
        success: true
      } as DebugProtocol.SetBreakpointsResponse;
      expect(adapter.getResponse(0)).toEqual(expectedResp);
    });
  });

  describe('Continue request', () => {
    let runSpy: Mock<ReturnType<typeof debuggerRequests.executeRequest>>;

    beforeEach(() => {
      adapter.addRequestThread('07cFAKE');
      runSpy = vi.fn<ReturnType<typeof debuggerRequests.executeRequest>>().mockResolvedValue('');
      vi.spyOn(debuggerRequests, 'executeRequest').mockReturnValue(runSpy);
    });

    it('Should continue successfully', async () => {
      await adapter.continueReq(
        {} as DebugProtocol.ContinueResponse,
        { threadId: 1 } as DebugProtocol.ContinueArguments
      );

      expect(adapter.getResponse(0).success).toBe(true);
      expect(adapter.getResponse(0).body.allThreadsContinued).toBe(false);
      expect(runSpy).toHaveBeenCalledTimes(1);
      expect(runSpy.mock.calls[0][0]).toBeInstanceOf(RunCommand);
    });

    it('Should not continue unknown thread', async () => {
      await adapter.continueReq(
        {} as DebugProtocol.ContinueResponse,
        { threadId: 2 } as DebugProtocol.ContinueArguments
      );

      adapter.clearIdleTimers();
      expect(adapter.getResponse(0).success).toBe(false);
      expect(runSpy).not.toHaveBeenCalled();
    });

    it('Should handle run command error response', async () => {
      runSpy.mockRejectedValue({ message: 'There was an error', action: 'Try again' });

      await adapter.continueReq(
        {} as DebugProtocol.ContinueResponse,
        { threadId: 1 } as DebugProtocol.ContinueArguments
      );

      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe('There was an error');
      expect(runSpy).toHaveBeenCalled();
    });
  });

  describe('Stepping', () => {
    let stepSpy: Mock<ReturnType<typeof debuggerRequests.executeRequest>>;

    beforeEach(() => {
      adapter.addRequestThread('07cFAKE');
      stepSpy = vi.fn<ReturnType<typeof debuggerRequests.executeRequest>>().mockResolvedValue('');
      vi.spyOn(debuggerRequests, 'executeRequest').mockReturnValue(stepSpy);
    });

    it('Step into should call proper command', async () => {
      await adapter.stepInRequest({} as DebugProtocol.StepInResponse, { threadId: 1 } as DebugProtocol.StepInArguments);

      expect(adapter.getResponse(0).success).toBe(true);
      expect(stepSpy).toHaveBeenCalledTimes(1);
      expect(stepSpy.mock.calls[0][0]).toBeInstanceOf(StepIntoCommand);
    });

    it('Step out should send proper command', async () => {
      await adapter.stepOutRequest(
        {} as DebugProtocol.StepOutResponse,
        { threadId: 1 } as DebugProtocol.StepOutArguments
      );

      expect(adapter.getResponse(0).success).toBe(true);
      expect(stepSpy).toHaveBeenCalledTimes(1);
      expect(stepSpy.mock.calls[0][0]).toBeInstanceOf(StepOutCommand);
    });

    it('Step over should send proper command', async () => {
      await adapter.nextRequest({} as DebugProtocol.NextResponse, { threadId: 1 } as DebugProtocol.NextArguments);

      expect(adapter.getResponse(0).success).toBe(true);
      expect(stepSpy).toHaveBeenCalledTimes(1);
      expect(stepSpy.mock.calls[0][0]).toBeInstanceOf(StepOverCommand);
    });
  });

  describe('Threads request', () => {
    it('Should return known debugged requests', () => {
      adapter.addRequestThread('07cFAKE1');
      adapter.addRequestThread('07cFAKE2');

      adapter.threadsReq({} as DebugProtocol.ThreadsResponse);

      expect(adapter.getResponses()).toHaveLength(1);
      expect(adapter.getResponse(0).success).toBe(true);
      const response = adapter.getResponse(0) as DebugProtocol.ThreadsResponse;
      expect(response.body.threads).toEqual([
        { id: 1, name: 'Request ID: 07cFAKE1' },
        { id: 2, name: 'Request ID: 07cFAKE2' }
      ]);
    });

    it('Should not return any debugged requests', () => {
      adapter.threadsReq({} as DebugProtocol.ThreadsResponse);

      expect(adapter.getResponses()).toHaveLength(1);
      expect(adapter.getResponse(0).success).toBe(true);
      const response = adapter.getResponse(0) as DebugProtocol.ThreadsResponse;
      expect(response.body.threads).toHaveLength(0);
    });
  });

  describe('Stacktrace request', () => {
    let stateSpy: Mock<ReturnType<typeof debuggerRequests.executeRequest>>;

    beforeEach(() => {
      adapter.addRequestThread('07cFAKE');
      stateSpy = vi.fn<ReturnType<typeof debuggerRequests.executeRequest>>().mockResolvedValue('{}');
      vi.spyOn(debuggerRequests, 'executeRequest').mockReturnValue(stateSpy);
    });

    it('Should not get state of unknown thread', async () => {
      await adapter.stackTraceRequest(
        {} as DebugProtocol.StackTraceResponse,
        { threadId: 2 } as DebugProtocol.StackTraceArguments
      );

      expect(adapter.getResponse(0).success).toBe(false);
      expect(stateSpy).not.toHaveBeenCalled();
    });

    it('Should return response with empty stackframes', async () => {
      stateSpy.mockResolvedValue('{"stateResponse":{"state":{"stack":{"stackFrame":[]}}}}');

      await adapter.stackTraceRequest(
        {} as DebugProtocol.StackTraceResponse,
        { threadId: 1 } as DebugProtocol.StackTraceArguments
      );

      expect(stateSpy).toHaveBeenCalled();
      const response = adapter.getResponse(0) as DebugProtocol.StackTraceResponse;
      expect(response.success).toBe(true);
      expect(response.body.stackFrames).toHaveLength(0);
    });

    it('Should process stack frame with local source', async () => {
      stateSpy.mockResolvedValue(
        '{"stateResponse":{"state":{"stack":{"stackFrame":[{"typeRef":"FooDebug","fullName":"FooDebug.test()","lineNumber":1,"frameNumber":0},{"typeRef":"BarDebug","fullName":"BarDebug.test()","lineNumber":2,"frameNumber":1}]}}}}'
      );
      const fileUri = 'file:///foo.cls';
      vi.spyOn(BreakpointService.prototype, 'getSourcePathFromTyperef').mockReturnValue(fileUri);

      await adapter.stackTraceRequest(
        {} as DebugProtocol.StackTraceResponse,
        { threadId: 1 } as DebugProtocol.StackTraceArguments
      );

      expect(stateSpy).toHaveBeenCalled();
      expect(stateSpy.mock.calls[0][0]).toBeInstanceOf(StateCommand);
      const response = adapter.getResponse(0) as DebugProtocol.StackTraceResponse;
      expect(response.success).toBe(true);
      const stackFrames = response.body.stackFrames;
      expect(stackFrames).toHaveLength(2);
      expect(stackFrames[0]).toEqual(
        new StackFrame(1000, 'FooDebug.test()', new Source('foo.cls', URI.parse(fileUri).fsPath), 1, 0)
      );
      expect(stackFrames[1]).toEqual(
        new StackFrame(1001, 'BarDebug.test()', new Source('foo.cls', URI.parse(fileUri).fsPath), 2, 0)
      );
    });

    it('Should process stack frame with unknown source', async () => {
      stateSpy.mockResolvedValue(
        '{"stateResponse":{"state":{"stack":{"stackFrame":[{"typeRef":"anon","fullName":"anon.execute()","lineNumber":2,"frameNumber":0}]}}}}'
      );

      await adapter.stackTraceRequest(
        {} as DebugProtocol.StackTraceResponse,
        { threadId: 1 } as DebugProtocol.StackTraceArguments
      );

      expect(stateSpy).toHaveBeenCalled();
      const response = adapter.getResponse(0) as DebugProtocol.StackTraceResponse;
      expect(response.success).toBe(true);
      const stackFrames = response.body.stackFrames;
      expect(stackFrames).toHaveLength(1);
      expect(stackFrames[0]).toEqual(new StackFrame(1000, 'anon.execute()', undefined, 2, 0));
    });

    it('Should handle state command error response', async () => {
      stateSpy.mockRejectedValue({ message: 'There was an error', action: 'Try again' });

      await adapter.stackTraceRequest(
        {} as DebugProtocol.StackTraceResponse,
        { threadId: 1 } as DebugProtocol.StackTraceArguments
      );

      expect(adapter.getResponse(0).success).toBe(false);
      expect(adapter.getResponse(0).message).toBe('There was an error');
      expect(stateSpy).toHaveBeenCalled();
    });
  });

  describe('Custom request', () => {
    describe('Hotswap warning', () => {
      it('Should log warning to debug console', async () => {
        await adapter.customRequest(HOTSWAP_REQUEST, {} as DebugProtocol.Response, undefined);

        expect(adapter.getEvents()).toHaveLength(1);
        expect(adapter.getEvents()[0].event).toBe('output');
        const outputEvent = adapter.getEvents()[0] as DebugProtocol.OutputEvent;
        expect(outputEvent.body.output).toContain(nls.localize('hotswap_warn_text'));
        expect(outputEvent.body.category).toBe('console');
      });
    });

    describe('Exception breakpoint request', () => {
      let reconcileExceptionBreakpointSpy: VitestMockInstance;

      beforeEach(() => {
        reconcileExceptionBreakpointSpy = vi
          .spyOn(BreakpointService.prototype, 'reconcileExceptionBreakpoints')
          .mockReturnValue(Effect.void);
        vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(sessionId);
      });

      it('Should create exception breakpoint', async () => {
        const requestArg = {
          exceptionInfo: {
            typeref: 'fooexception',
            label: 'fooexception',
            breakMode: EXCEPTION_BREAKPOINT_BREAK_MODE_ALWAYS,
            uri: 'file:///fooexception.cls'
          }
        } as SetExceptionBreakpointsArguments;
        await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, requestArg);

        expect(reconcileExceptionBreakpointSpy).toHaveBeenCalledTimes(1);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0]).toHaveLength(3);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][1]).toBe(sessionId);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][2]).toEqual(requestArg.exceptionInfo);
        expect(adapter.getEvents()[0].event).toBe('output');
        expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain(
          nls.localize('created_exception_breakpoint_text', 'fooexception')
        );
      });

      it('Should remove exception breakpoint', async () => {
        const requestArg = {
          exceptionInfo: {
            typeref: 'fooexception',
            label: 'fooexception',
            breakMode: EXCEPTION_BREAKPOINT_BREAK_MODE_NEVER,
            uri: 'file:///fooexception.cls'
          }
        } as SetExceptionBreakpointsArguments;

        await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, requestArg);

        expect(reconcileExceptionBreakpointSpy).toHaveBeenCalledTimes(1);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0]).toHaveLength(3);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][1]).toBe(sessionId);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][2]).toEqual(requestArg.exceptionInfo);
        expect(adapter.getEvents()[0].event).toBe('output');
        expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain(
          nls.localize('removed_exception_breakpoint_text', 'fooexception')
        );
      });

      it('Should ignore unknown break mode', async () => {
        const requestArg = {
          exceptionInfo: {
            typeref: 'fooexception',
            label: 'fooexception',
            breakMode: 'unhandled',
            uri: 'file:///fooexception.cls'
          }
        } as SetExceptionBreakpointsArguments;

        await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, requestArg);

        expect(reconcileExceptionBreakpointSpy).toHaveBeenCalledTimes(1);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0]).toHaveLength(3);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][1]).toBe(sessionId);
        expect(reconcileExceptionBreakpointSpy.mock.calls[0][2]).toEqual(requestArg.exceptionInfo);
        expect(adapter.getEvents()).toHaveLength(0);
      });

      it('Should not call breakpoint service with undefined request args', async () => {
        await adapter.customRequest(EXCEPTION_BREAKPOINT_REQUEST, {} as DebugProtocol.Response, undefined);

        expect(reconcileExceptionBreakpointSpy).not.toHaveBeenCalled();
      });

      it('Should not call breakpoint service with undefined exception info', async () => {
        await adapter.customRequest(
          EXCEPTION_BREAKPOINT_REQUEST,
          {} as DebugProtocol.Response,
          {} as SetExceptionBreakpointsArguments
        );

        expect(reconcileExceptionBreakpointSpy).not.toHaveBeenCalled();
      });
    });

    describe('List exception breakpoints', () => {
      let getExceptionBreakpointCacheSpy: VitestMockInstance;
      const knownExceptionBreakpoints = new Map([
        ['fooexception', SalesforceId.make('07b000000000001')],
        ['barexception', SalesforceId.make('07b000000000002')]
      ]);

      beforeEach(() => {
        getExceptionBreakpointCacheSpy = vi
          .spyOn(BreakpointService.prototype, 'getExceptionBreakpointCache')
          .mockReturnValue(knownExceptionBreakpoints);
      });

      it('Should return list of breakpoint typerefs', async () => {
        await adapter.customRequest(LIST_EXCEPTION_BREAKPOINTS_REQUEST, {} as DebugProtocol.Response, undefined);

        expect(getExceptionBreakpointCacheSpy).toHaveBeenCalledTimes(1);
        expect(adapter.getResponse(0).success).toBe(true);
        expect(adapter.getResponse(0).body.typerefs).toEqual(expect.arrayContaining(['fooexception', 'barexception']));
      });
    });
  });

  describe('Logging', () => {
    let breakpointService: BreakpointService;
    let response: DebugProtocol.Response;
    const lineNumberMapping: Map<string, LineBreakpointsInTyperef[]> = new Map();
    const typerefMapping: Map<string, string> = new Map();
    const fooUri = 'file:///foo.cls';
    lineNumberMapping.set(fooUri, [
      { typeref: 'foo', lines: [1, 2] },
      { typeref: 'foo$inner', lines: [3, 4] }
    ]);
    lineNumberMapping.set('file:///bar.cls', [{ typeref: 'bar', lines: [3, 4] }]);
    typerefMapping.set('foo', fooUri);
    typerefMapping.set('foo$inner', fooUri);
    typerefMapping.set('bar', 'file:///bar.cls');

    beforeEach(() => {
      response = {
        command: '',
        success: true,
        request_seq: 0,
        seq: 0,
        type: 'response'
      };
      breakpointService = adapter.getBreakpointService();
      breakpointService.setValidLines(lineNumberMapping, typerefMapping);
    });

    it('Should not log without an error', () => {
      adapter.reportSessionError(response, undefined);

      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('Should not log error without an error message', () => {
      adapter.reportSessionError(response, {});
      expect(response.message).toBe(nls.localize('unexpected_error_help_text'));
    });

    it('Should error to console with unexpected error schema', () => {
      adapter.reportSessionError(response, { subject: 'There was an error' });

      expect(adapter.getEvents()[0].event).toBe('output');
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain('[object Object]');
    });

    it('Should report a string error to the console', () => {
      adapter.reportSessionError(response, 'There was an error');

      expect(adapter.getEvents()[0].event).toBe('output');
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain('There was an error');
    });

    it('Should log debugger event to console', () => {
      const msg: DebuggerMessage = {
        event: {
          createdDate: new Date().toUTCString(),
          replayId: 0
        },
        sobject: {
          SessionId: sessionId,
          BreakpointId: '07bFAKE',
          RequestId: '07cFAKE',
          Type: 'Debug',
          Line: 5,
          Description: 'inner[4]|A user debug message',
          Stacktrace: 'A stacktrace'
        }
      };

      adapter.logEvent(msg);
      expect(adapter.getEvents()[0].event).toBe('output');
      const outputEvent = adapter.getEvents()[0] as DebugProtocol.OutputEvent;
      expect(outputEvent.body.output).toContain(
        `${msg.event.createdDate} | ${msg.sobject.Type} | Request: ${msg.sobject.RequestId} | Breakpoint: ${msg.sobject.BreakpointId} | Line: ${msg.sobject.Line} | ${msg.sobject.Description} |${os.EOL}${msg.sobject.Stacktrace}`
      );
      expect(outputEvent.body.source!.path).toBe(URI.parse(fooUri).fsPath);
      expect(outputEvent.body.line).toBe(4);
    });
  });

  describe('Debugger events', () => {
    let sessionConnectedSpy: VitestMockInstance;
    let sessionStopSpy: VitestMockInstance;
    const assertExceptionBreakpointId = SalesforceId.make('07b000000000001');
    const fooExceptionBreakpointId = SalesforceId.make('07b000000000002');
    const innerExceptionBreakpointId = SalesforceId.make('07b000000000003');
    const triggerExceptionBreakpointId = SalesforceId.make('07b000000000004');
    const knownExceptionBreakpoints = new Map([
      [`${SALESFORCE_EXCEPTION_PREFIX}AssertException`, assertExceptionBreakpointId],
      ['namespace/fooexception', fooExceptionBreakpointId],
      ['namespace/MyClass$InnerException', innerExceptionBreakpointId],
      [`${TRIGGER_EXCEPTION_PREFIX}namespace/MyTrigger$InnerException`, triggerExceptionBreakpointId]
    ]);

    beforeEach(() => {
      vi.spyOn(BreakpointService.prototype, 'getExceptionBreakpointCache').mockReturnValue(knownExceptionBreakpoints);
      sessionStopSpy = vi.spyOn(SessionService.prototype, 'forceStop');
      sessionConnectedSpy = vi.spyOn(SessionService.prototype, 'isConnected').mockReturnValue(true);
      vi.spyOn(SessionService.prototype, 'getSessionId').mockReturnValue(sessionId);
    });

    it('[SessionTerminated] - Should stop session service', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SessionTerminated',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(sessionStopSpy).toHaveBeenCalledTimes(1);
      expect(adapter.getEvents()).toHaveLength(3);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect((adapter.getEvents()[0] as OutputEvent).body.output).toContain('foo');
      expect(adapter.getEvents()[1].event).toBe(SHOW_MESSAGE_EVENT);
      const showMessageEvent = adapter.getEvents()[1];
      expect(showMessageEvent.body).toEqual({
        type: VscodeDebuggerMessageType.Error,
        message: 'foo'
      } as VscodeDebuggerMessage);
      expect(adapter.getEvents()[2].event).toBe('terminated');
    });

    it('[SessionTerminated] - Should not stop session service if session IDs do not match', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: '456',
          Type: 'SessionTerminated',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(sessionStopSpy).not.toHaveBeenCalled();
      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('[SessionTerminated] - Should not stop session service if it is not connected', () => {
      sessionConnectedSpy.mockReturnValue(false);
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SessionTerminated',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(sessionStopSpy).not.toHaveBeenCalled();
      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('[RequestStarted] - Should create new request thread', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'RequestStarted',
          RequestId: '07cFAKE'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getRequestThreads().get(1)).toBe('07cFAKE');
      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[RequestFinished] - Should delete request thread', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'RequestFinished',
          RequestId: '07cFAKE1'
        }
      };
      adapter.addRequestThread('07cFAKE1');
      adapter.addRequestThread('07cFAKE2');
      const variables = [
        new ApexVariable(newStringValue('var1'), ApexVariableKind.Static),
        new ApexVariable(newStringValue('var2'), ApexVariableKind.Global)
      ];
      const variableReference = adapter.createVariableContainer(new DummyContainer(variables));
      adapter.getVariableContainerReferenceByApexId().set(0, variableReference);
      const frameInfo = new ApexDebugStackFrameInfo('07cFAKE1', 0);
      const frameId = adapter.createStackFrameInfo(frameInfo);

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(2);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect(adapter.getEvents()[1].event).toBe('thread');
      const threadEvent = adapter.getEvents()[1] as ThreadEvent;
      expect(threadEvent.body.reason).toBe('exited');
      expect(threadEvent.body.threadId).toBe(1);

      expect(adapter.getVariableContainer(variableReference)).toBeDefined();
      expect(adapter.getStackFrameInfo(frameId)).toBeDefined();

      expect(adapter.getVariableContainerReferenceByApexId().has(0)).toBe(true);
    });

    it('[RequestFinished] - Should not handle unknown request', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'RequestFinished',
          RequestId: '07cFAKE123'
        }
      };
      adapter.addRequestThread('07cFAKE');

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('[RequestFinished] - Should clear variable handles', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'RequestFinished',
          RequestId: '07cFAKE1'
        }
      };
      adapter.addRequestThread('07cFAKE1');
      const variables = [
        new ApexVariable(newStringValue('var1'), ApexVariableKind.Static),
        new ApexVariable(newStringValue('var2'), ApexVariableKind.Global)
      ];
      const variableReference = adapter.createVariableContainer(new DummyContainer(variables));
      adapter.getVariableContainerReferenceByApexId().set(0, variableReference);
      const frameInfo = new ApexDebugStackFrameInfo('07cFAKE1', 0);
      const frameId = adapter.createStackFrameInfo(frameInfo);

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(0);
      expect(adapter.getEvents()).toHaveLength(2);

      expect(adapter.getVariableContainer(variableReference)).toBeUndefined();
      expect(adapter.getStackFrameInfo(frameId)).toBeUndefined();

      expect(adapter.getVariableContainerReferenceByApexId().has(0)).toBe(false);
    });

    it('[Resumed] - Should send continued event', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Resumed',
          RequestId: '07cFAKE'
        }
      };
      adapter.addRequestThread('07cFAKE');

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[Resumed] - Should not handle unknown request', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Resumed',
          RequestId: '07cFAKE123'
        }
      };
      adapter.addRequestThread('07cFAKE');

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(0);
    });

    it('[Stopped] - Should send breakpoint stopped event', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE',
          BreakpointId: '07bFAKE'
        }
      };
      adapter.addRequestThread('07cFAKE');
      const variables = [
        new ApexVariable(newStringValue('var1'), ApexVariableKind.Static),
        new ApexVariable(newStringValue('var2'), ApexVariableKind.Global)
      ];
      const variableReference = adapter.createVariableContainer(new DummyContainer(variables));
      adapter.getVariableContainerReferenceByApexId().set(0, variableReference);
      const frameInfo = new ApexDebugStackFrameInfo('07cFAKE', 0);
      const frameId = adapter.createStackFrameInfo(frameInfo);

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(2);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect(adapter.getEvents()[1].event).toBe('stopped');
      const stoppedEvent = adapter.getEvents()[1] as StoppedEvent;
      expect(stoppedEvent.body).toEqual({
        threadId: 1,
        reason: ''
      });

      expect(adapter.getVariableContainer(variableReference)).toBeUndefined();
      expect(adapter.getStackFrameInfo(frameId)).toBeUndefined();

      expect(adapter.getVariableContainerReferenceByApexId().has(0)).toBe(false);
    });

    it('[Stopped] - Should display exception type when stopped on exception breakpoint', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE',
          BreakpointId: assertExceptionBreakpointId
        }
      };
      adapter.addRequestThread('07cFAKE');
      adapter.handleEvent(message);

      const stoppedEvent = adapter.getEvents()[1] as StoppedEvent;
      expect(stoppedEvent.body).toEqual({
        threadId: 1,
        reason: 'AssertException'
      });
    });

    it('[Stopped] - Should display exception for namespaced orgs', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE',
          BreakpointId: fooExceptionBreakpointId
        }
      };
      adapter.addRequestThread('07cFAKE');
      adapter.handleEvent(message);

      const stoppedEvent = adapter.getEvents()[1] as StoppedEvent;
      expect(stoppedEvent.body).toEqual({
        threadId: 1,
        reason: 'namespace.fooexception'
      });
    });

    it('[Stopped] - Should display exception for namespaced org with exception as inner class', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE',
          BreakpointId: innerExceptionBreakpointId
        }
      };
      adapter.addRequestThread('07cFAKE');
      adapter.handleEvent(message);

      const stoppedEvent = adapter.getEvents()[1] as StoppedEvent;
      expect(stoppedEvent.body).toEqual({
        threadId: 1,
        reason: 'namespace.MyClass.InnerException'
      });
    });

    it('[Stopped] - Should display exception for namespaced org with exception as inner class in a trigger', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE',
          BreakpointId: triggerExceptionBreakpointId
        }
      };
      adapter.addRequestThread('07cFAKE');
      adapter.handleEvent(message);

      const stoppedEvent = adapter.getEvents()[1] as StoppedEvent;
      expect(stoppedEvent.body).toEqual({
        threadId: 1,
        reason: 'namespace.MyTrigger.InnerException'
      });
    });

    it('[Stopped] - Should send stepping stopped event', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE-without-breakpoint'
        }
      };
      adapter.addRequestThread('07cFAKE-without-breakpoint');

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(1);
      expect(adapter.getEvents()).toHaveLength(2);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect(adapter.getEvents()[1].event).toBe('stopped');
      const threadEvent = adapter.getEvents()[1] as ThreadEvent;
      expect(threadEvent.body.reason).toBe('');
      expect(threadEvent.body.threadId).toBe(1);
    });

    it('[Stopped] - Should not handle without request ID', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(0); // must have no registered request thread
      expect(adapter.getEvents()).toHaveLength(0); // must not handle an event without a request id
    });

    it('[Stopped] - Should not clear variable handles', () => {
      const message: DebuggerMessage = {
        event: {
          replayId: 0
        } as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Stopped',
          RequestId: '07cFAKE1',
          BreakpointId: '07bFAKE'
        }
      };
      adapter.addRequestThread('07cFAKE1');
      adapter.addRequestThread('07cFAKE2');
      const variables = [
        new ApexVariable(newStringValue('var1'), ApexVariableKind.Static),
        new ApexVariable(newStringValue('var2'), ApexVariableKind.Global)
      ];
      const variableReference = adapter.createVariableContainer(new DummyContainer(variables));
      adapter.getVariableContainerReferenceByApexId().set(0, variableReference);
      const frameInfo = new ApexDebugStackFrameInfo('07cFAKE2', 0);
      const frameId = adapter.createStackFrameInfo(frameInfo);

      adapter.handleEvent(message);

      expect(adapter.getRequestThreads().size).toBe(2);
      expect(adapter.getEvents()).toHaveLength(2);

      expect(adapter.getVariableContainer(variableReference)).toBeDefined();
      expect(adapter.getStackFrameInfo(frameId)).toBeDefined();

      expect(adapter.getVariableContainerReferenceByApexId().has(0)).toBe(true);
    });

    it('[SystemWarning] - Should send events with description', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SystemWarning',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(2);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect(adapter.getEvents()[1].event).toBe(SHOW_MESSAGE_EVENT);
      const showMessageEvent = adapter.getEvents()[1];
      expect(showMessageEvent.body).toEqual({
        type: VscodeDebuggerMessageType.Warning,
        message: 'foo'
      } as VscodeDebuggerMessage);
    });

    it('[SystemWarning] - Should not send event without description', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SystemWarning'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[SystemGack] - Should send events with description', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SystemGack',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(2);
      expect(adapter.getEvents()[0].event).toBe('output');
      expect(adapter.getEvents()[1].event).toBe(SHOW_MESSAGE_EVENT);
      const showMessageEvent = adapter.getEvents()[1];
      expect(showMessageEvent.body).toEqual({
        type: VscodeDebuggerMessageType.Error,
        message: 'foo'
      } as VscodeDebuggerMessage);
    });

    it('[SystemGack] - Should not send event without description', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SystemGack'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[ApexException] - Should log event', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'ApexException',
          Description: 'foo'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[Debug] - Should log event', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'Debug',
          Description: 'foo[8]|real message'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });

    it('[SystemInfo] - Should log event', () => {
      const message: DebuggerMessage = {
        event: {} as StreamingEvent,
        sobject: {
          SessionId: sessionId,
          Type: 'SystemInfo',
          Description: 'Request will not be debugged'
        }
      };

      adapter.handleEvent(message);

      expect(adapter.getEvents()).toHaveLength(1);
      expect(adapter.getEvents()[0].event).toBe('output');
    });
  });
});
