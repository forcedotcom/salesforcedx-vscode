/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as OtelTracer from '@effect/opentelemetry/OtelTracer';
import * as Resource from '@effect/opentelemetry/Resource';
import { it } from '@effect/vitest';
import type { ReadableLogRecord } from '@opentelemetry/sdk-logs';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { CliId, OrgId, TargetOrgRef } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import { OrgChanges, orgLayers } from '../../../src/core/defaultOrgRef';
import * as appInsights from '../../../src/observability/appInsights';
import { redactingConsoleLoggerLayer } from '../../../src/observability/redactingConsoleLogger';
import { makeSdkLayer as NodeSdkLayerFor } from '../../../src/observability/spansNode';
import { makeSdkLayer as WebSdkLayerFor } from '../../../src/observability/spansWeb';
import type * as LocalTracing from '../../../src/observability/localTracing';
import { getSpanCreationIdentity } from '../../../src/observability/spanTransformProcessor';
import { ServicesSdkLayer } from '../../../src/observability/spans';

const { exportedSpans, exportedLogs, localTraces } = vi.hoisted(() => ({
  exportedSpans: [] as ReadableSpan[],
  exportedLogs: [] as ReadableLogRecord[],
  localTraces: { enabled: false }
}));
vi.mock('../../../src/observability/localTracing', async importOriginal => ({
  ...(await importOriginal<typeof LocalTracing>()),
  getConsoleTracesEnabled: () => false,
  getLocalTracesEnabled: () => localTraces.enabled,
  getFileTracesEnabled: () => true,
  getLogLevel: () => 'Info'
}));
vi.mock('@opentelemetry/exporter-trace-otlp-http', () => ({
  // eslint-disable-next-line prefer-arrow/prefer-arrow-functions -- Native SDK constructs the exporter with new.
  OTLPTraceExporter: vi.fn(function () {
    return {
      export: (_spans: ReadableSpan[], callback: (result: { code: number }) => void) => callback({ code: 0 }),
      shutdown: () => Promise.resolve()
    };
  })
}));

beforeEach(() => {
  exportedSpans.length = 0;
  exportedLogs.length = 0;
  localTraces.enabled = false;
});
afterEach(() => {
  vi.restoreAllMocks();
});

vi.mock('../../../src/observability/otlpFileSpanExporterNode', () => ({
  // eslint-disable-next-line prefer-arrow/prefer-arrow-functions -- The SDK calls this mock with new; arrows are not constructors.
  OtlpFileSpanExporterNode: vi.fn(function () {
    return {
      export: (spans: ReadableSpan[], callback: (result: { code: number }) => void) => {
        exportedSpans.push(...spans);
        callback({ code: 0 });
      },
      shutdown: () => Promise.resolve()
    };
  })
}));
vi.mock('../../../src/observability/otlpFileLogExporterNode', () => ({
  // eslint-disable-next-line prefer-arrow/prefer-arrow-functions -- The SDK calls this mock with new; arrows are not constructors.
  OtlpFileLogExporterNode: vi.fn(function () {
    return {
      export: (logs: ReadableLogRecord[], callback: (result: { code: number }) => void) => {
        exportedLogs.push(...logs);
        callback({ code: 0 });
      },
      shutdown: () => Promise.resolve()
    };
  })
}));
vi.mock('../../../src/observability/otlpFileSpanExporterWeb', () => ({
  // eslint-disable-next-line prefer-arrow/prefer-arrow-functions -- The SDK calls this mock with new; arrows are not constructors.
  OtlpFileSpanExporterWeb: vi.fn(function () {
    return {
      export: (spans: ReadableSpan[], callback: (result: { code: number }) => void) => {
        exportedSpans.push(...spans);
        callback({ code: 0 });
      },
      shutdown: () => Promise.resolve()
    };
  })
}));

// Keep the live clock for SDK batching, OTLP export and shutdown.
it.layer(orgLayers, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect.each([
    ['node', NodeSdkLayerFor],
    ['web', WebSdkLayerFor]
  ] as const)(
    'flushes queued %s SDK spans through the V4 Flusher before disposal',
    ([_platform, sdkLayerFor], { expect }) =>
      Effect.gen(function* () {
        vi.spyOn(appInsights, 'isProductionTelemetryExportEnabled').mockReturnValue(false);
        const sdk = sdkLayerFor({ extensionName: 'explicit-flush', extensionVersion: '1.0.0' });

        yield* Effect.gen(function* () {
          yield* Effect.void.pipe(Effect.withSpan('queued.command'));
          expect(exportedSpans).toHaveLength(0);
          yield* OtlpExporter.Flusher.use(flusher => flusher.flush);
          expect(
            exportedSpans
              .filter(span => span.name === 'queued.command')
              .map(span => span.resource.attributes['extension.name'])
          ).toEqual(['explicit-flush']);
        }).pipe(Effect.provide(sdk));
      })
  );

  effectTest.effect(
    'uses one authoritative org ref before runtime publication, freezes span identity and retains per-extension SDK/console loggers',
    ({ expect }) =>
      Effect.gen(function* () {
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(appInsights, 'isProductionTelemetryExportEnabled').mockReturnValue(false);
        const changes = yield* OrgChanges;
        const orgA = Schema.decodeUnknownSync(OrgId)('00D000000000001');
        const orgB = Schema.decodeUnknownSync(OrgId)('00D000000000002');
        const cliId = Schema.decodeUnknownSync(CliId)('00000000-0000-4000-8000-000000000001');
        const updateOrg = (orgId: typeof orgA) =>
          changes.update(() => Effect.succeed({ orgId, cliId, instanceName: 'NA1' }));
        const sdkFor = (extensionName: string) =>
          NodeSdkLayerFor({ extensionName, extensionVersion: '1.0.0' }).pipe(
            Layer.provideMerge(redactingConsoleLoggerLayer)
          );
        const firstScope = yield* Scope.fork(yield* Effect.scope);
        const secondScope = yield* Scope.fork(yield* Effect.scope);

        yield* updateOrg(orgA);
        const first = yield* Layer.buildWithScope(sdkFor('first-extension'), firstScope);
        const spanA = yield* OtelTracer.currentOtelSpan.pipe(
          Effect.tap(() => Effect.logInfo('first log 00D000000000000!secret')),
          Effect.withSpan('first.command'),
          Effect.provideContext(first)
        );
        yield* updateOrg(orgB);
        const second = yield* Layer.buildWithScope(sdkFor('second-extension'), secondScope);
        const spanB = yield* OtelTracer.currentOtelSpan.pipe(
          Effect.tap(() => Effect.logInfo('second log')),
          Effect.withSpan('second.command'),
          Effect.provideContext(second)
        );
        expect(getSpanCreationIdentity(spanA).orgId).toBe(orgA);
        expect(getSpanCreationIdentity(spanB).orgId).toBe(orgB);
        expect(getSpanCreationIdentity(spanA).cliId).toBe(cliId);
        expect(spanA).toMatchObject({ resource: { attributes: { 'extension.name': 'first-extension' } } });
        expect(spanB).toMatchObject({ resource: { attributes: { 'extension.name': 'second-extension' } } });
        expect(consoleLog).toHaveBeenCalledTimes(2);
        expect(consoleLog.mock.calls.flat().join(' ')).not.toContain('!secret');
        yield* Scope.close(firstScope, Exit.void);
        yield* Scope.close(secondScope, Exit.void);
        expect(exportedSpans.filter(span => span.name === 'first.command')).toHaveLength(1);
        expect(exportedSpans.filter(span => span.name === 'second.command')).toHaveLength(1);
        const events = exportedSpans.find(span => span.name === 'first.command')?.events;
        expect(events).toHaveLength(1);
        expect(events?.[0]?.name).toContain('first log');
        expect(events?.[0]?.name).not.toContain('!secret');
        expect(exportedLogs.map(log => log.resource.attributes['extension.name'])).toEqual([
          'first-extension',
          'second-extension'
        ]);
      })
  );

  effectTest.effect(
    'flushes local OTLP and SDK file logs together before owner disposal, with one console message',
    ({ expect }) =>
      Effect.gen(function* () {
        localTraces.enabled = true;
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(appInsights, 'isProductionTelemetryExportEnabled').mockReturnValue(false);
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => Promise.resolve(new Response('{}')));
        const ref = yield* TargetOrgRef;
        const sdk = NodeSdkLayerFor({ extensionName: 'both-sinks', extensionVersion: '1.0.0' }).pipe(
          Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
          Layer.provideMerge(redactingConsoleLoggerLayer)
        );

        yield* Effect.gen(function* () {
          yield* Effect.logInfo('both sinks log');
          yield* OtlpExporter.Flusher.use(flusher => flusher.flush);
          expect(exportedLogs).toHaveLength(1);
          expect(exportedLogs[0]?.resource.attributes['extension.name']).toBe('both-sinks');
          expect(consoleLog).toHaveBeenCalledTimes(1);
          expect(fetch).toHaveBeenCalledTimes(1);
          const body = yield* Effect.promise(() => new Response(fetch.mock.calls[0]?.[1]?.body).text());
          expect(body).toContain('both sinks log');
          expect(body).toContain('both-sinks');
          expect(yield* TargetOrgRef).toBe(ref);
        }).pipe(Effect.provide(sdk));
      })
  );

  effectTest.effect('shares one services SDK across bootstrap and domain scopes with the same memo map', ({ expect }) =>
    Effect.gen(function* () {
      vi.spyOn(appInsights, 'isProductionTelemetryExportEnabled').mockReturnValue(false);
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const memoMap = yield* Layer.makeMemoMap;
      const bootstrapScope = yield* Scope.fork(yield* Effect.scope);
      const domainScope = yield* Scope.fork(yield* Effect.scope);
      const sdk = () => ServicesSdkLayer().pipe(Layer.provideMerge(redactingConsoleLoggerLayer));
      const bootstrap = yield* Layer.buildWithMemoMap(sdk(), memoMap, bootstrapScope);
      const domain = yield* Layer.buildWithMemoMap(sdk(), memoMap, domainScope);
      expect(Context.get(domain, Resource.Resource)).toBe(Context.get(bootstrap, Resource.Resource));

      yield* Scope.close(bootstrapScope, Exit.void);
      yield* Effect.logInfo('domain remains active').pipe(
        Effect.andThen(OtlpExporter.Flusher.use(flusher => flusher.flush)),
        Effect.provideContext(domain)
      );
      expect(exportedLogs).toHaveLength(1);
      expect(consoleLog).toHaveBeenCalledTimes(1);
    })
  );
});
