/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as OtelTracer from '@effect/opentelemetry/OtelTracer';
import { it } from '@effect/vitest';
import { trace } from '@opentelemetry/api';
import * as Effect from 'effect/Effect';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { test, type MockInstance } from 'vitest';
import type { ExtensionContext, OutputChannel } from 'vscode';
import * as vscode from 'vscode';
import { ChannelService, TargetOrgRef, type CliId, type OrgId } from '@salesforce/vscode-services/v2';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { orgLayers } from '../../../src/core/defaultOrgRef';
import { ChannelServiceLayer } from '../../../src/vscode/channelService';
import { getSpanCreationIdentity, setSpanCreationIdentity } from '../../../src/observability/spanTransformProcessor';
import {
  buildLegacySpanAttributes,
  createLegacyTelemetrySpan,
  getLegacyTelemetrySender,
  LEGACY_DEFAULT_AI_CONNECTION_STRING,
  LEGACY_O11Y_ENABLED_ATTR,
  LEGACY_O11Y_ENDPOINT_ATTR,
  LEGACY_PRODUCT_FEATURE_ID_ATTR,
  LEGACY_TELEMETRY_SOURCE_ATTR,
  LEGACY_TELEMETRY_SOURCE_VALUE,
  legacySpanName,
  resolveLegacyConnectionString
} from '../../../src/observability/legacyTelemetrySender';

const { mockCurrentOtelSpan } = vi.hoisted(() => ({
  mockCurrentOtelSpan: {
    effect: undefined as typeof OtelTracer.currentOtelSpan | undefined
  }
}));
vi.mock('@effect/opentelemetry/OtelTracer', async importOriginal => {
  const actual = await importOriginal<typeof OtelTracer>();
  return {
    ...actual,
    get currentOtelSpan() {
      return mockCurrentOtelSpan.effect ?? actual.currentOtelSpan;
    }
  };
});

const warning = vi.fn();
const makeTelemetryRuntime = () =>
  ManagedRuntime.make(
    Layer.merge(
      orgLayers,
      Layer.mock(ChannelService, {
        appendToChannel: (message: string) =>
          Effect.sync(() => {
            warning(message);
          })
      })
    )
  );
const telemetryRuntime = makeTelemetryRuntime();
let publishedRuntime = telemetryRuntime;
vi.mock('../../../src/servicesRuntime', () => ({
  getServicesRuntime: () => Effect.succeed(publishedRuntime)
}));

vi.mock('../../../src/observability/redactingConsoleLogger', () => ({
  runOnServicesRuntime: (effect: unknown) => effect
}));

const baseIdentity = {
  cliId: 'cli-id' as CliId,
  webUserId: 'web-id',
  orgId: '00Dxx0000000000' as OrgId,
  devHubId: '00Dhub0000000000' as OrgId,
  orgEdition: 'Developer Edition',
  orgShape: 'Production' as const,
  telemetryClassification: 'nonGov' as const
};

describe('resolveLegacyConnectionString', () => {
  test('uses ec3632 key when no aiKey and no otelConnectionString', () => {
    expect(resolveLegacyConnectionString({})).toBe(LEGACY_DEFAULT_AI_CONNECTION_STRING);
    expect(resolveLegacyConnectionString(undefined)).toBe(LEGACY_DEFAULT_AI_CONNECTION_STRING);
    expect(LEGACY_DEFAULT_AI_CONNECTION_STRING).toBe(
      'InstrumentationKey=ec3632a4-df47-47a4-98dc-8134cacbaf7e;IngestionEndpoint=https://eastus-1.in.applicationinsights.azure.com/;LiveEndpoint=https://eastus.livediagnostics.monitor.azure.com/;ApplicationId=979a1e0f-0487-4941-85f5-85ef1ebb7919'
    );
  });

  test('uses caller aiKey when present', () => {
    expect(resolveLegacyConnectionString({ aiKey: 'ec3632a4-df47-47a4-98dc-8134cacbaf7e' })).toBe(
      'InstrumentationKey=ec3632a4-df47-47a4-98dc-8134cacbaf7e'
    );
  });

  test('prefers otelConnectionString over aiKey', () => {
    const full = 'InstrumentationKey=abc;IngestionEndpoint=https://east.in.applicationinsights.azure.com/';
    expect(resolveLegacyConnectionString({ otelConnectionString: full, aiKey: 'other' })).toBe(full);
  });
});

describe('legacySpanName', () => {
  test('names spans extensionId/eventName', () => {
    expect(legacySpanName('my-ext', 'activationEvent')).toBe('my-ext/activationEvent');
  });
});

describe('buildLegacySpanAttributes', () => {
  test('marks spans with the legacy telemetry source', () => {
    const attributes = buildLegacySpanAttributes({ kind: 'event', name: 'e', identity: baseIdentity });
    expect(attributes[LEGACY_TELEMETRY_SOURCE_ATTR]).toBe(LEGACY_TELEMETRY_SOURCE_VALUE);
  });

  test('commandExecution carries attribute command equal to properties.commandName', () => {
    const attributes = buildLegacySpanAttributes({
      kind: 'event',
      name: 'commandExecution',
      properties: { extensionName: 'my-ext', commandName: 'myCommand' },
      identity: baseIdentity
    });
    expect(attributes.command).toBe('myCommand');
  });

  test('carries org identity for span properties', () => {
    const attributes = buildLegacySpanAttributes({ kind: 'event', name: 'e', identity: baseIdentity });
    expect(attributes).toMatchObject({
      orgId: '00Dxx0000000000',
      devHubOrgId: '00Dhub0000000000',
      cliId: 'cli-id',
      webUserId: 'web-id'
    });
  });
});

describe('setSpanCreationIdentity', () => {
  test('stamps gov identity for GatedSpanExporter', () => {
    const span = {};
    setSpanCreationIdentity(span, { telemetryClassification: 'gov' });
    expect(getSpanCreationIdentity(span as never).telemetryClassification).toBe('gov');
  });
});

const captureOtelSpan = () => {
  const attributes = new Map<string, string | number>();
  const span = {
    setAttribute: vi.fn((key: string, value: string | number) => attributes.set(key, value))
  };
  mockCurrentOtelSpan.effect = Effect.succeed(span as never);
  return { span, attributes };
};

const restoreOtelSpan = () => {
  mockCurrentOtelSpan.effect = undefined;
};

describe('createLegacyTelemetrySpan', () => {
  const senderConfig = {
    extensionName: 'test-ext',
    extensionVersion: '1.0.0',
    callerO11y: { enabled: false }
  };

  afterEach(() => {
    restoreOtelSpan();
    vi.restoreAllMocks();
  });

  it.effect('stamps send-time identity on the current Effect span', ({ expect }) =>
    Effect.gen(function* () {
      const { span, attributes } = captureOtelSpan();
      yield* createLegacyTelemetrySpan(senderConfig, {
        kind: 'event',
        name: 'commandExecution',
        properties: { extensionName: 'test-ext', commandName: 'myCommand' },
        identity: baseIdentity
      });

      expect(attributes.get('command')).toBe('myCommand');
      expect(attributes.get(LEGACY_TELEMETRY_SOURCE_ATTR)).toBe(LEGACY_TELEMETRY_SOURCE_VALUE);
      expect(attributes.get('common.extname')).toBe('test-ext');
      expect(getSpanCreationIdentity(span as never).telemetryClassification).toBe('nonGov');
    })
  );

  it.effect('keeps exception name and message on the error span without rejecting the sender', ({ expect }) =>
    Effect.gen(function* () {
      const { attributes } = captureOtelSpan();
      yield* createLegacyTelemetrySpan(senderConfig, {
        kind: 'exception',
        name: 'myError',
        message: 'boom',
        identity: baseIdentity
      });
      expect(attributes.get('exceptionName')).toBe('myError');
      expect(attributes.get('exceptionMessage')).toBe('boom');
    })
  );

  it.effect('stamps the caller O11y config for the router when enabled', ({ expect }) =>
    Effect.gen(function* () {
      const { attributes } = captureOtelSpan();
      yield* createLegacyTelemetrySpan(
        {
          ...senderConfig,
          callerO11y: {
            endpoint: 'https://caller.test/metrics',
            enabled: true,
            productFeatureId: 'aJC123'
          }
        },
        { kind: 'event', name: 'e', identity: baseIdentity }
      );
      expect(attributes.get(LEGACY_O11Y_ENABLED_ATTR)).toBe('true');
      expect(attributes.get(LEGACY_O11Y_ENDPOINT_ATTR)).toBe('https://caller.test/metrics');
      expect(attributes.get(LEGACY_PRODUCT_FEATURE_ID_ATTR)).toBe('aJC123');
    })
  );

  it.effect('stamps O11y disabled when the caller never opted in', ({ expect }) =>
    Effect.gen(function* () {
      const { attributes } = captureOtelSpan();
      yield* createLegacyTelemetrySpan(senderConfig, { kind: 'event', name: 'e', identity: baseIdentity });
      expect(attributes.get(LEGACY_O11Y_ENABLED_ATTR)).toBe('false');
      expect(attributes.get(LEGACY_O11Y_ENDPOINT_ATTR)).toBeUndefined();
    })
  );
});

describe('getLegacyTelemetrySender', () => {
  beforeAll(() => telemetryRuntime.runPromise(TargetOrgRef));
  afterAll(() => telemetryRuntime.dispose());

  beforeEach(() => {
    publishedRuntime = telemetryRuntime;
  });

  afterEach(() => {
    restoreOtelSpan();
    vi.restoreAllMocks();
  });

  test('snapshots DefaultOrgInfo before deferred send executes', async () => {
    const context = {
      extension: { packageJSON: { name: 'test-ext', version: '1.0.0' } },
      extensionMode: 1
    } as unknown as ExtensionContext;
    const ref = await telemetryRuntime.runPromise(TargetOrgRef);
    await Effect.runPromise(
      SubscriptionRef.set(ref, {
        cliId: 'first-cli' as CliId,
        webUserId: 'first-web',
        orgId: '00Dxx0000000000' as OrgId,
        isSandbox: true
      })
    );
    const send = getLegacyTelemetrySender(context)({ kind: 'event', name: 'e' });
    await Effect.runPromise(
      SubscriptionRef.set(ref, {
        cliId: 'later-cli' as CliId,
        webUserId: 'later-web',
        orgId: '00Dxx0000000000' as OrgId,
        isScratch: true
      })
    );
    const { attributes } = captureOtelSpan();

    try {
      await send();

      expect(attributes.get('cliId')).toBe('first-cli');
      expect(attributes.get('userId')).toBe('first-cli');
      expect(attributes.get('webUserId')).toBe('first-web');
      expect(attributes.get('orgShape')).toBe('Sandbox');
    } finally {
      await Effect.runPromise(SubscriptionRef.set(ref, {}));
    }
  });

  test('does not use the process-global OTel tracer API', async () => {
    const getTracer = vi.spyOn(trace, 'getTracer');
    const context = {
      extension: { packageJSON: { name: 'test-ext', version: '1.0.0' } },
      extensionMode: 1
    } as unknown as ExtensionContext;

    captureOtelSpan();
    await getLegacyTelemetrySender(context)({ kind: 'event', name: 'e' })();

    expect(getTracer).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith('test-ext: telemetry seed missing — degraded session');
  });

  test('keeps deferred sends bound to their owner instead of running through a replacement runtime', async () => {
    const owner = makeTelemetryRuntime();
    await owner.runPromise(TargetOrgRef);
    publishedRuntime = owner;
    const context = {
      extension: { packageJSON: { name: 'test-ext', version: '1.0.0' } },
      extensionMode: 1
    } as unknown as ExtensionContext;
    const sender = getLegacyTelemetrySender(context);
    await owner.dispose();
    publishedRuntime = telemetryRuntime;
    const { attributes } = captureOtelSpan();
    const deferred = sender({ kind: 'event', name: 'closed-owner' });
    await expect(deferred()).rejects.toBeDefined();
    expect(attributes.size).toBe(0);
  });

  test('writes the degraded-session warning through the actual owned channel without disposing it', async () => {
    const output = {
      name: 'Services',
      append: vi.fn(),
      appendLine: vi.fn(),
      clear: vi.fn(),
      replace: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      dispose: vi.fn()
    } satisfies OutputChannel;
    const createOutput: MockInstance = vi.mocked(vscode.window.createOutputChannel);
    createOutput.mockReturnValue(output);
    const owner = ManagedRuntime.make(Layer.merge(orgLayers, ChannelServiceLayer));
    await owner.runPromise(TargetOrgRef);
    publishedRuntime = owner;
    try {
      const context = {
        extension: { packageJSON: { name: 'test-ext', version: '1.0.0' } },
        extensionMode: 1
      } as unknown as ExtensionContext;
      expect(() => getLegacyTelemetrySender(context)).not.toThrow();
      expect(output.appendLine).toHaveBeenCalledExactlyOnceWith('test-ext: telemetry seed missing — degraded session');
      expect(output.dispose).not.toHaveBeenCalled();
    } finally {
      publishedRuntime = telemetryRuntime;
      await owner.dispose();
    }
    expect(output.dispose).toHaveBeenCalledTimes(1);
  });
});
