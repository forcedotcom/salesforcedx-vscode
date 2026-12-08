/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import * as Effect from 'effect/Effect';
import { O11ySpanExporter } from '../../../src/observability/o11ySpanExporter';
import { disposeServicesRuntime } from '../../../src/servicesRuntime';

const { initialize, logEventWithSchema } = vi.hoisted(() => ({
  initialize: vi.fn<() => Promise<void>>(),
  logEventWithSchema: vi.fn()
}));
const fetch = vi.fn<typeof globalThis.fetch>();

vi.mock('@salesforce/o11y-reporter', () => ({
  O11yService: {
    getInstance: () => ({
      initialize,
      enableAutoBatching: vi.fn(),
      logEvent: vi.fn(),
      logEventWithSchema,
      forceFlush: () => Promise.resolve()
    })
  }
}));

const TOKEN = 'export-secret';

const exportFailed = (): Promise<ExportResult> =>
  new Promise(resolve => {
    new O11ySpanExporter('ext', 'https://example.test').export([], resolve);
  });

const consoleOutput = (): string =>
  vi
    .spyOn(console, 'log')
    .mock.calls.map(call => String(call[0]))
    .join('\n');

describe('O11ySpanExporter export failure', () => {
  beforeEach(() => {
    initialize.mockRejectedValue(new Error('export failed 00D000000000000!export-secret'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Effect.runPromise(disposeServicesRuntime());
  });

  const assertRedactedFailure = (result: ExportResult, output: string): void => {
    expect(result.code).toBe(ExportResultCode.FAILED);
    expect(result.error?.message).toContain(TOKEN);
    expect(output).toContain('O11ySpanExporter export failed:');
    expect(output).toContain('<REDACTED ACCESS TOKEN>');
    expect(output).not.toContain(TOKEN);
  };

  it('runs the catchAll log through the redacting logger when the services runtime is unset', async () => {
    const result = await exportFailed();

    assertRedactedFailure(result, consoleOutput());
  });
});

describe('O11ySpanExporter PFT delivery', () => {
  const commandSpan = (attributes: ReadableSpan['attributes']): ReadableSpan =>
    ({
      name: 'command',
      resource: { attributes: { 'extension.name': 'source-ext', 'extension.version': '1.0.0' } },
      attributes: { command: 'ext.publish', ...attributes },
      status: { code: 0 },
      spanContext: () => ({ traceId: 'trace', spanId: 'span' }),
      startTime: [0, 0],
      endTime: [1, 0],
      duration: [1, 0]
    }) as unknown as ReadableSpan;

  const exportSpans = async (localIngestionEndpoint?: string): Promise<ExportResult> => {
    const exporter = new O11ySpanExporter('ext', 'https://example.test', 'aJC123', localIngestionEndpoint);
    try {
      return await new Promise<ExportResult>(resolve => {
        exporter.export([commandSpan({ pftEventName: ' publishModel ' }), commandSpan({})], resolve);
      });
    } finally {
      await exporter.shutdown();
    }
  };

  beforeEach(() => {
    initialize.mockReset().mockResolvedValue(undefined);
    logEventWithSchema.mockClear();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('logs custom and default PFT event names with the PDP schema in production', async () => {
    expect(await exportSpans()).toEqual({ code: ExportResultCode.SUCCESS });
    expect(logEventWithSchema.mock.calls).toEqual([
      [
        {
          eventName: 'publishModel',
          productFeatureId: 'aJC123',
          contextName: 'orgId::devhubId',
          contextValue: 'undefined::undefined',
          componentId: 'source-ext.ext.publish'
        },
        expect.any(Object)
      ],
      [
        {
          eventName: 'vscodeExtension.executed',
          productFeatureId: 'aJC123',
          contextName: 'orgId::devhubId',
          contextValue: 'undefined::undefined',
          componentId: 'source-ext.ext.publish'
        },
        expect.any(Object)
      ]
    ]);
  });

  it('posts regular O11y and tagged PFT records to /o11y without using the reporter', async () => {
    fetch.mockResolvedValue(new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    expect(await exportSpans('http://localhost:3003/')).toEqual({ code: ExportResultCode.SUCCESS });
    expect(initialize).not.toHaveBeenCalled();
    expect(logEventWithSchema).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('http://localhost:3003/o11y');
    expect(init?.method).toBe('POST');
    expect(await new Response(init?.body).json()).toEqual({
      extensionName: 'ext',
      events: [
        {
          name: 'command',
          success: true,
          measurements: { duration: 1000 },
          properties: {
            'common.extname': 'source-ext',
            'common.extversion': '1.0.0',
            command: 'ext.publish',
            pftEventName: ' publishModel ',
            traceID: 'trace',
            spanID: 'span'
          }
        },
        {
          schema: 'pdp',
          eventName: 'publishModel',
          productFeatureId: 'aJC123',
          contextName: 'orgId::devhubId',
          contextValue: 'undefined::undefined',
          componentId: 'source-ext.ext.publish'
        },
        {
          name: 'command',
          success: true,
          measurements: { duration: 1000 },
          properties: {
            'common.extname': 'source-ext',
            'common.extversion': '1.0.0',
            command: 'ext.publish',
            traceID: 'trace',
            spanID: 'span'
          }
        },
        {
          schema: 'pdp',
          eventName: 'vscodeExtension.executed',
          productFeatureId: 'aJC123',
          contextName: 'orgId::devhubId',
          contextValue: 'undefined::undefined',
          componentId: 'source-ext.ext.publish'
        }
      ]
    });
  });
});
