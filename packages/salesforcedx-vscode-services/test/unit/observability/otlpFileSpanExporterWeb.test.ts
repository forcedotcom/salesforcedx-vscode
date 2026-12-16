/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { OtlpFileSpanExporterWeb } from '../../../src/observability/otlpFileSpanExporterWeb';

const span = {
  name: 'local-span',
  kind: SpanKind.INTERNAL,
  parentSpanContext: undefined,
  spanContext: () => ({ traceId: 'trace', spanId: 'span' }),
  startTime: [1, 0],
  endTime: [2, 0],
  duration: [1, 0],
  status: { code: SpanStatusCode.OK },
  attributes: {},
  links: [],
  events: [],
  resource: { attributes: { 'extension.name': 'test', 'extension.version': '1' } },
  instrumentationScope: { name: 'test-scope' }
} as unknown as ReadableSpan;

describe('OtlpFileSpanExporterWeb', () => {
  // FetchHttpClient's Context.Reference captures one fetch function; keep its identity stable across cases.
  const fetch = vi.fn<typeof globalThis.fetch>();
  beforeEach(() => vi.stubGlobal('fetch', fetch));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts spans as JSON via HttpClient', async () => {
    fetch.mockResolvedValue(new Response(null, { status: 200 }));
    const exporter = new OtlpFileSpanExporterWeb();
    const result = await new Promise<ExportResult>(resolve => exporter.export([span], resolve));

    expect(result.code).toBe(ExportResultCode.SUCCESS);
    expect(fetch).toHaveBeenCalledWith(
      new URL('http://localhost:3003/otlp-spans'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'content-type': 'application/json' })
      })
    );
    expect(JSON.parse(await new Response(fetch.mock.calls[0]?.[1]?.body).text()).lines).toHaveLength(1);
    await exporter.shutdown();
  });

  it('reports both failed sends but warns only once when fetch rejects', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exporter = new OtlpFileSpanExporterWeb();

    const first = await new Promise<ExportResult>(resolve => exporter.export([span], resolve));
    const second = await new Promise<ExportResult>(resolve => exporter.export([span], resolve));

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(first.code).toBe(ExportResultCode.FAILED);
    expect(second.code).toBe(ExportResultCode.FAILED);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Local span export failed at localhost:3003'));
    await exporter.shutdown();
  });
});
