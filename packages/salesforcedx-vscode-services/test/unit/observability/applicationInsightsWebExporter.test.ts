/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ApplicationInsightsWebExporter } from '../../../src/observability/applicationInsightsWebExporter';
import {
  LEGACY_TELEMETRY_SOURCE_ATTR,
  LEGACY_TELEMETRY_SOURCE_VALUE
} from '../../../src/observability/legacyTelemetrySender';
import { ExportResultCode } from '@opentelemetry/core';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';

const span = {
  name: 'web-span',
  kind: SpanKind.INTERNAL,
  parentSpanContext: undefined,
  spanContext: () => ({ traceId: 'trace', spanId: 'span' }),
  startTime: [1, 0],
  endTime: [2, 0],
  duration: [1, 0],
  status: { code: SpanStatusCode.OK },
  attributes: {},
  resource: { attributes: { 'extension.name': 'test', 'extension.version': '1' } }
} as unknown as ReadableSpan;

describe('ApplicationInsightsWebExporter', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('does not construct or dispose a reporter before a valid send', async () => {
    const reporter = { dispose: vi.fn().mockResolvedValue(undefined) };
    const makeReporter = vi.fn(() => reporter);
    const exporter = new ApplicationInsightsWebExporter(makeReporter as never);

    expect(makeReporter).not.toHaveBeenCalled();
    await exporter.shutdown();
    expect(makeReporter).not.toHaveBeenCalled();
    expect(reporter.dispose).not.toHaveBeenCalled();
  });

  it('constructs on the first valid send and disposes the initialized reporter', async () => {
    const reporter = {
      sendDangerousTelemetryEvent: vi.fn(),
      sendDangerousTelemetryErrorEvent: vi.fn(),
      dispose: vi.fn().mockResolvedValue(undefined)
    };
    const exporter = new ApplicationInsightsWebExporter(vi.fn(() => reporter) as never);
    await new Promise<void>(resolve =>
      exporter.export([span], result => {
        expect(result.code).toBe(ExportResultCode.SUCCESS);
        resolve();
      })
    );

    expect(reporter.sendDangerousTelemetryEvent).toHaveBeenCalledTimes(1);
    await exporter.shutdown();
    expect(reporter.dispose).toHaveBeenCalledTimes(1);
  });

  it('passes legacy numeric measurements through as numbers', async () => {
    const reporter = {
      sendDangerousTelemetryEvent: vi.fn(),
      sendDangerousTelemetryErrorEvent: vi.fn(),
      dispose: vi.fn().mockResolvedValue(undefined)
    };
    const exporter = new ApplicationInsightsWebExporter(vi.fn(() => reporter) as never);
    const legacy = {
      ...span,
      attributes: {
        [LEGACY_TELEMETRY_SOURCE_ATTR]: LEGACY_TELEMETRY_SOURCE_VALUE,
        executionTime: 50,
        commandName: 'myCommand'
      }
    } as unknown as ReadableSpan;
    await new Promise<void>(resolve =>
      exporter.export([legacy], result => {
        expect(result.code).toBe(ExportResultCode.SUCCESS);
        resolve();
      })
    );

    expect(reporter.sendDangerousTelemetryEvent).toHaveBeenCalledWith(
      'web-span',
      expect.anything(),
      expect.objectContaining({ executionTime: 50, duration: 50 })
    );
  });

  it('posts local web events as JSON via HttpClient', async () => {
    vi.stubEnv('ESBUILD_WEB_LOCAL', '1');
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const makeReporter = vi.fn();
    const exporter = new ApplicationInsightsWebExporter(makeReporter as never);

    await new Promise<void>(resolve =>
      exporter.export([span], result => {
        expect(result.code).toBe(ExportResultCode.SUCCESS);
        resolve();
      })
    );

    expect(fetch).toHaveBeenCalledWith(
      new URL('http://localhost:3003/v2.1/track'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'content-type': 'application/json' })
      })
    );
    expect(JSON.parse(await new Response(fetch.mock.calls[0]?.[1]?.body).text())).toMatchObject({
      name: 'web-span',
      eventType: 'event'
    });
    expect(makeReporter).not.toHaveBeenCalled();
    await exporter.shutdown();
  });
});
