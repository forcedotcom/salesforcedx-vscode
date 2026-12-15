/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MockInstance as VitestMockInstance } from 'vitest';
import * as os from 'node:os';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { ExportResultCode } from '@opentelemetry/core';
import type { SpanExporter } from '@opentelemetry/sdk-trace-base';
import { isInternalUser } from '../../../src/observability/spanAttributesNode';
import { setSpanCreationIdentity, SpanTransformProcessor } from '../../../src/observability/spanTransformProcessor';

describe('isInternalUser', () => {
  let hostnameSpy: VitestMockInstance;

  beforeEach(() => {
    hostnameSpy = vi.spyOn(os, 'hostname').mockReturnValue('laptop.example.com');
  });

  it('should return true on Desktop when hostname ends with internal.salesforce.com', () => {
    hostnameSpy.mockReturnValue('machine.internal.salesforce.com');
    expect(isInternalUser('Desktop')).toBe('true');
  });

  it('should return false on Desktop when hostname does not match', () => {
    expect(isInternalUser('Desktop')).toBe('false');
  });

  it('should return undefined on Web', () => {
    expect(isInternalUser('Web')).toBeUndefined();
  });

  it('should return false on Desktop when os.hostname is unavailable', () => {
    hostnameSpy.mockReturnValue(undefined);
    expect(isInternalUser('Desktop')).toBe('false');
  });

  it('should return undefined when uiKindString is undefined', () => {
    hostnameSpy.mockReturnValue('machine.internal.salesforce.com');
    expect(isInternalUser(undefined)).toBeUndefined();
    expect(hostnameSpy).not.toHaveBeenCalled();
  });
});

describe('SpanTransformProcessor legacy identity', () => {
  it('removes live identity that is absent from the frozen send-time snapshot', () => {
    const attributes: Record<string, string | number> = { telemetrySource: 'legacy' };
    const span = {
      parentSpanContext: undefined,
      resource: { attributes: { 'extension.name': 'caller-ext', 'extension.version': '1.0.0' } },
      attributes,
      setAttribute: vi.fn((key: string, value: string | number) => {
        attributes[key] = value;
      })
    } as unknown as Parameters<SpanTransformProcessor['onStart']>[0];
    const processor = new SpanTransformProcessor({
      exporter: {} as never,
      getIdentitySnapshot: () => ({ orgId: 'live-org', telemetryClassification: 'nonGov' }) as never
    });

    processor.onStart(span, {} as Parameters<SpanTransformProcessor['onStart']>[1]);
    setSpanCreationIdentity(span, { telemetryClassification: 'unknown' });
    processor.onEnding(span);

    expect(attributes.orgId).toBeUndefined();
    expect(attributes.userId).toBeUndefined();
    expect(attributes.isSandbox).toBeUndefined();
    expect(attributes['common.vscodemachineid']).toEqual(expect.any(String));
  });
});

it('exports queued spans with creation identity using native processor forceFlush', async () => {
  const exportSpans = vi.fn<SpanExporter['export']>((_spans, callback) => {
    callback({ code: ExportResultCode.SUCCESS });
  });
  const processor = new SpanTransformProcessor({
    exporter: { export: exportSpans, shutdown: () => Promise.resolve() },
    getIdentitySnapshot: () => ({ webUserId: 'creation-user', telemetryClassification: 'unknown' })
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  try {
    provider.getTracer('queued-export').startSpan('queued').end();
    expect(exportSpans).not.toHaveBeenCalled();
    await provider.forceFlush();
    expect(exportSpans).toHaveBeenCalledTimes(1);
    expect(exportSpans.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ name: 'queued', attributes: expect.objectContaining({ webUserId: 'creation-user' }) })
    ]);
  } finally {
    await provider.shutdown();
  }
});

it('retains native processor rejection for a failed queued export callback', async () => {
  const error = new Error('native export failed');
  const processor = new SpanTransformProcessor({
    exporter: {
      export: (_spans, callback) => callback({ code: ExportResultCode.FAILED, error }),
      shutdown: () => Promise.resolve()
    },
    getIdentitySnapshot: () => ({ telemetryClassification: 'unknown' })
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  try {
    provider.getTracer('failed-export').startSpan('failed').end();
    await expect(processor.forceFlush()).rejects.toBe(error);
  } finally {
    await provider.shutdown();
  }
});
