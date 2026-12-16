/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as Effect from 'effect/Effect';
import * as Deferred from 'effect/Deferred';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { ControllerService } from '../src/controllerService';
import { DrivableVscodeLaunchError } from '../src/errors';
import { createDrivableVscodeMcpServer, shutdownDrivableVscodeMcpServer } from '../src/mcpServer';

vi.mock('@salesforce/playwright-vscode-ext', () => ({ redactValue: (value: unknown) => value }));

const text = (result: CallToolResult): string => {
  const content = result.content[0];
  expect(content.type).toBe('text');
  return content.type === 'text' ? content.text : '';
};
const callTool = async (client: Client, name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
  const result = await client.callTool({ name, arguments: args }, CallToolResultSchema);
  return CallToolResultSchema.parse(result);
};

describe('drivable VS Code MCP server', () => {
  const start = vi.fn<
    () => Effect.Effect<{ runId: string; artifactDir: string; workspaceDir: string }, DrivableVscodeLaunchError>
  >(() => Effect.succeed({ runId: 'run-1', artifactDir: '/artifacts/run-1', workspaceDir: '/workspace' }));
  const observation = {
    observation: { sequence: 1, title: 'Drivable VS Code' },
    screenshot: Uint8Array.from([1, 2, 3])
  };
  const observeForMcp = Effect.sync(() => observation);
  const act = vi.fn(() => Effect.void);
  const addFinding = vi.fn(() => Effect.void);
  const status = Effect.succeed({
    state: 'running' as const,
    runId: 'run-1',
    artifactDir: '/artifacts/run-1',
    findingCount: 0
  });
  const finish = Effect.void;
  // Only the handlers exercised by this transport contract need concrete service outputs.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- partial test service for an internal SDK boundary
  const service = {
    start,
    observe: Effect.die('unused'),
    observeForMcp,
    act,
    addFinding,
    status,
    finish
  } as unknown as ControllerService['Service'];
  const runtime = ManagedRuntime.make(Layer.succeed(ControllerService, service));
  let server: Awaited<ReturnType<typeof createDrivableVscodeMcpServer>>;
  const client = new Client({ name: 'drivable-vscode-contract-test', version: '1.0.0' });

  beforeAll(async () => {
    server = await createDrivableVscodeMcpServer(runtime);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  beforeEach(() => {
    start.mockImplementation(() =>
      Effect.succeed({ runId: 'run-1', artifactDir: '/artifacts/run-1', workspaceDir: '/workspace' })
    );
    act.mockImplementation(() => Effect.void);
    addFinding.mockImplementation(() => Effect.void);
    observation.screenshot = Uint8Array.from([1, 2, 3]);
  });

  afterAll(async () => Promise.all([client.close(), server.close()]));

  test('initializes with tool capability and publishes six Effect-generated input schemas', async () => {
    expect(client.getServerCapabilities()).toEqual(expect.objectContaining({ tools: {} }));
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(['start', 'observe', 'act', 'add_finding', 'status', 'finish']);
    expect(tools.every(tool => tool.inputSchema.type === 'object')).toBe(true);
    expect(tools.find(tool => tool.name === 'start')?.inputSchema.required).toEqual(['objective']);
    expect(tools.find(tool => tool.name === 'start')?.inputSchema.properties?.objective).toEqual(
      expect.objectContaining({ type: 'string', minLength: 1 })
    );
    expect(tools.find(tool => tool.name === 'act')?.inputSchema.required).toEqual(['observationSequence', 'action']);
  });

  test('calls tools through the Effect runtime and preserves text and image results', async () => {
    const started = await callTool(client, 'start', { objective: 'Check command feedback' });
    expect(JSON.parse(text(started))).toEqual({
      runId: 'run-1',
      artifactDir: '/artifacts/run-1',
      workspaceDir: '/workspace'
    });
    expect(start).toHaveBeenCalledWith('Check command feedback', {
      objective: 'Check command feedback',
      extensionMode: 'vsix'
    });

    const observed = await callTool(client, 'observe', {});
    expect(JSON.parse(text(observed))).toEqual({ sequence: 1, title: 'Drivable VS Code' });
    expect(observed.content[1]).toEqual({ type: 'image', data: 'AQID', mimeType: 'image/png' });
  });

  test('returns a tool error when Effect Schema rejects call arguments', async () => {
    const result = await callTool(client, 'act', { observationSequence: 0, action: { kind: 'press', key: 'Enter' } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('observationSequence');
    expect(act).not.toHaveBeenCalled();
  });

  test.each([
    new Uint8Array(),
    Uint8Array.from([0xff]),
    Uint8Array.from([0, 0x80]),
    Uint8Array.from([0, 0xff, 0x80]),
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0xff, 0x80, 0xfe]),
    Uint8Array.from([0x42, 0, 0xff, 0x80, 0x42]).subarray(1, 4)
  ])('preserves screenshot bytes as padded Base64: %j', async screenshot => {
    observation.screenshot = screenshot;

    const observed = await callTool(client, 'observe', {});

    expect(observed.content).toEqual([
      { type: 'text', text: JSON.stringify(observation.observation, undefined, 2) },
      { type: 'image', data: Buffer.from(screenshot).toString('base64'), mimeType: 'image/png' }
    ]);
  });

  test('decodes JSON nulls for optional MCP fields consistently with the advertised schema', async () => {
    const started = await callTool(client, 'start', {
      objective: 'Start with omitted optional values',
      artifactRoot: null
    });
    expect(started.isError).not.toBe(true);

    const acted = await callTool(client, 'act', {
      observationSequence: 1,
      action: { kind: 'click', role: 'button', name: 'Continue', exact: null }
    });
    expect(acted.isError).not.toBe(true);
  });

  test('reports the underlying VS Code launch failure', async () => {
    start.mockImplementation(() =>
      Effect.fail(
        new DrivableVscodeLaunchError({
          message: 'VS Code workbench failed to become ready',
          cause:
            'listen EINVAL: invalid argument /var/folders/.../salesforce-drivable-vscode-user-data-123456/1.14-main.sock'
        })
      )
    );

    const result = await callTool(client, 'start', { objective: 'Launch VS Code' });

    expect(result.isError).toBe(true);
    expect(JSON.parse(text(result))).toEqual({
      name: 'DrivableVscodeLaunchError',
      message: 'VS Code workbench failed to become ready',
      cause:
        'listen EINVAL: invalid argument /var/folders/.../salesforce-drivable-vscode-user-data-123456/1.14-main.sock'
    });
  });

  test('shutdown interrupts active handlers before finishing and closing', async () => {
    const active = await Effect.runPromise(Deferred.make<void>());
    const interrupted = await Effect.runPromise(Deferred.make<void>());
    const finishOrder: string[] = [];
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- partial test service for an internal SDK boundary
    const blockingService = {
      start,
      observe: Effect.die('unused'),
      observeForMcp: Deferred.succeed(active, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined))
      ),
      act,
      addFinding,
      status,
      finish
    } as unknown as ControllerService['Service'];
    const blockingRuntime = ManagedRuntime.make(Layer.succeed(ControllerService, blockingService));
    const blockingServer = await createDrivableVscodeMcpServer(
      blockingRuntime,
      Deferred.await(interrupted).pipe(Effect.andThen(Effect.sync(() => finishOrder.push('finish'))))
    );
    const blockingClient = new Client({ name: 'drivable-vscode-shutdown-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([blockingServer.connect(serverTransport), blockingClient.connect(clientTransport)]);
    const request = blockingClient.callTool({ name: 'observe', arguments: {} }, CallToolResultSchema);
    await active.pipe(Deferred.await, Effect.runPromise);

    await Effect.runPromise(shutdownDrivableVscodeMcpServer(blockingServer));

    await expect(request).rejects.toThrow();
    expect(finishOrder).toEqual(['finish']);
    await blockingClient.close();
  });
});
