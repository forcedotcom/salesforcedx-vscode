/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { AzureMonitorTraceExporter } from '@azure/monitor-opentelemetry-exporter';
import * as NodeSdk from '@effect/opentelemetry/NodeSdk';
import type { ExportResult } from '@opentelemetry/core';
import { SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { Global } from '@salesforce/core/global';
import type { SdkLayerConfig } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import * as OtlpLogger from 'effect/observability/OtlpLogger';
import * as OtlpSerialization from 'effect/observability/OtlpSerialization';
import * as References from 'effect/References';
import { join } from 'node:path';
import { DEFAULT_AI_CONNECTION_STRING } from './appInsights';
import { AppInsightsRoutingExporter } from './appInsightsRoutingExporter';
import { ApplicationInsightsNodeExporter } from './applicationInsightsNodeExporter';
import { makeLocalEnvelopeSender } from './localEnvelopeSender';
import { getLocalTracesEnabled, getLocalLogsEndpoint, getLogLevel } from './localTracing';
import { OtlpFileLogExporterNode } from './otlpFileLogExporterNode';
import { OtlpFileSpanExporterNode } from './otlpFileSpanExporterNode';
import { getDesktopSpanAttributes } from './spanAttributesNode';
import { buildSdkConfiguration } from './spanSdkConfiguration';
import { isSpanValidForProductionTelemetry } from './spanUtils';

export class FilteredAzureMonitorTraceExporter extends AzureMonitorTraceExporter {
  constructor(options: ConstructorParameters<typeof AzureMonitorTraceExporter>[0], localIngestionEndpoint?: string) {
    super(options);
    // @ts-expect-error -- `shouldCreateResourceMetric` is a private SDK field; suppresses the never-sampled _OTELRESOURCE_/_APPRESOURCEPREVIEW_ metric (~22% AI ingestion).
    this.shouldCreateResourceMetric = false;
    // Dev/test: divert envelopes to the local span file server over plain HTTP. The Azure SDK
    // force-upgrades http→https (connectionStringParser.sanitizeUrl), so the endpoint can't be
    // carried in the connection string — we swap the private sender instead. See localEnvelopeSender.
    if (localIngestionEndpoint) {
      // @ts-expect-error -- `sender` is a private SDK field; intentionally overriding the transport.
      this.sender = makeLocalEnvelopeSender(localIngestionEndpoint);
    }
  }

  public override async export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): Promise<void> {
    return super.export(spans.filter(isSpanValidForProductionTelemetry), resultCallback);
  }
}

/** Plain OpenTelemetry configuration shared by the native V3 and V4 SDK layers. */
export const nodeSdkConfigurationFor = Effect.fn('nodeSdkConfigurationFor')((input: SdkLayerConfig) => {
  const { enableCustomEventsFromSpans, connectionString, localIngestionEndpoint } = input;
  // connectionString is normalized (otelConnectionString preferred over aiKey, bare UUIDs wrapped)
  // and defaulted by sdkLayerConfig.ts. This `?? DEFAULT` is a safety net for SdkLayerConfig
  // constructed directly (e.g. tests) without going through those helpers.
  const effectiveConnectionString = connectionString ?? DEFAULT_AI_CONNECTION_STRING;

  // localIngestionEndpoint is set in dev/test (sdkLayerConfig.resolveLocalIngestionEndpoint) and, when
  // present, diverts App Insights envelopes to the local span file server (see exporters below).

  return buildSdkConfiguration({
    //manually bump this to cause rebuilds/bust cache
    serviceVersion: '2026-03-02T01:00.304Z',
    getPlatformSpanAttributes: getDesktopSpanAttributes,
    appInsights: {
      // legacy spans (telemetrySource=legacy) route to per-caller keys inside the router
      make: () =>
        new AppInsightsRoutingExporter({
          makeDefault: () =>
            enableCustomEventsFromSpans
              ? // customEvents path (LogRecord-based)
                new ApplicationInsightsNodeExporter(effectiveConnectionString, localIngestionEndpoint)
              : // dependencies path
                new FilteredAzureMonitorTraceExporter(
                  {
                    connectionString: effectiveConnectionString,
                    storageDirectory: join(Global.SF_DIR, 'vscode-extensions-telemetry')
                  },
                  localIngestionEndpoint
                ),
          makeLegacy: (legacyConnectionString: string) =>
            new ApplicationInsightsNodeExporter(legacyConnectionString, localIngestionEndpoint)
        }),
      ...(enableCustomEventsFromSpans || localIngestionEndpoint
        ? {}
        : { exportTimeoutMillis: 15_000, maxQueueSize: 1000 })
    },
    makeFileSpanExporter: () => new OtlpFileSpanExporterNode(),
    makeFileLogRecordProcessor: () => new SimpleLogRecordProcessor(new OtlpFileLogExporterNode()),
    bypassGovernance: Boolean(localIngestionEndpoint),
    localIngestionEndpoint
  })(input).pipe(Effect.map(config => ({ config })));
});

export const NodeSdkLayerFor = (input: SdkLayerConfig) => {
  const { extensionName, extensionVersion } = input;
  return Layer.unwrap(
    Effect.gen(function* () {
      const { config } = yield* nodeSdkConfigurationFor(input);
      const flusher = yield* OtlpExporter.Flusher;
      return NodeSdk.layer(() => config).pipe(
        Layer.provideMerge(
          Layer.effectDiscard(
            flusher.register(
              Effect.promise(async () => {
                await Promise.all(
                  [...config.spanProcessor, ...config.logRecordProcessor].map(processor => processor.forceFlush())
                );
              })
            )
          )
        )
      );
    })
  ).pipe(
    Layer.provideMerge(OtlpExporter.layerFlusher),
    Layer.merge(Layer.succeed(References.MinimumLogLevel, getLogLevel())),
    sdk =>
      getLocalTracesEnabled()
        ? OtlpLogger.layer({
            // OTLPTraceExporter reads OTEL_EXPORTER_OTLP_ENDPOINT internally; OtlpLogger does not, so we resolve it here
            url: getLocalLogsEndpoint(),
            resource: { serviceName: extensionName, serviceVersion: extensionVersion }
          }).pipe(
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(OtlpSerialization.layerJson),
            Layer.provideMerge(sdk)
          )
        : sdk
  );
};
