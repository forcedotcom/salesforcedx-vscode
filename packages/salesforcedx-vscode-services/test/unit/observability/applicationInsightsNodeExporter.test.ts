/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExportResultCode, type ExportResult } from '@opentelemetry/core';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { DEFAULT_AI_CONNECTION_STRING } from '../../../src/observability/appInsights';
import { ApplicationInsightsNodeExporter } from '../../../src/observability/applicationInsightsNodeExporter';
import type { LocalEnvelopeSender } from '../../../src/observability/localEnvelopeSender';
import { setSpanCreationIdentity } from '../../../src/observability/spanTransformProcessor';

const { send } = vi.hoisted(() => ({ send: vi.fn<LocalEnvelopeSender['exportEnvelopes']>() }));
vi.mock('../../../src/observability/localEnvelopeSender', () => ({
  makeLocalEnvelopeSender: () => ({ exportEnvelopes: send, shutdown: () => Promise.resolve() })
}));

it('exports a custom event with the span creation identity through the native log exporter', async () => {
  const sent = Promise.withResolvers<unknown[]>();
  send.mockImplementation(envelopes => {
    sent.resolve(envelopes);
    return Promise.resolve({ code: ExportResultCode.SUCCESS });
  });
  const exporter = new ApplicationInsightsNodeExporter(DEFAULT_AI_CONNECTION_STRING, 'http://localhost:3003');
  const provider = new NodeTracerProvider();
  const span = provider.getTracer('custom-events').startSpan('custom-event');
  setSpanCreationIdentity(span, { webUserId: 'creation-user', telemetryClassification: 'unknown' });
  span.end();
  const emitted = Promise.withResolvers<ExportResult>();
  exporter.export([span as unknown as ReadableSpan], emitted.resolve);
  try {
    expect(await emitted.promise).toEqual({ code: ExportResultCode.SUCCESS });
    expect(await sent.promise).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          baseType: 'EventData',
          baseData: expect.objectContaining({
            name: 'custom-event',
            properties: expect.objectContaining({ webUserId: 'creation-user' }),
            measurements: expect.objectContaining({ duration: expect.any(Number) })
          })
        })
      })
    ]);
  } finally {
    await exporter.shutdown();
    await provider.shutdown();
  }
});
