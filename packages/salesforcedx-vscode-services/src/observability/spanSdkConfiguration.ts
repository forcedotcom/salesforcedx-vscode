/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Attributes } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import type { LogRecordProcessor } from '@opentelemetry/sdk-logs';
import { ConsoleSpanExporter, type BatchSpanProcessorOptions, type SpanExporter } from '@opentelemetry/sdk-trace';
import type { SdkLayerConfig } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { GatedSpanExporter } from './gatedSpanExporter';
import { getConsoleTracesEnabled, getFileTracesEnabled, getLocalTracesEnabled } from './localTracing';
import { O11yRoutingExporter } from './o11yRoutingExporter';
import { O11ySpanExporter } from './o11ySpanExporter';
import { RedactingSpanProcessor } from './redactingSpanProcessor';
import { SpanTransformProcessor, spanIdentitySnapshot } from './spanTransformProcessor';

type PlatformSdkOptions = {
  serviceVersion: string;
  resourceAttributes?: Attributes;
  getPlatformSpanAttributes?: ConstructorParameters<typeof SpanTransformProcessor>[0]['getPlatformSpanAttributes'];
  appInsights: Pick<BatchSpanProcessorOptions, 'exportTimeoutMillis' | 'maxQueueSize'> & { make: () => SpanExporter };
  makeFileSpanExporter: () => SpanExporter;
  makeFileLogRecordProcessor?: () => LogRecordProcessor;
  bypassGovernance: boolean;
  localIngestionEndpoint?: string;
};

/** Build the common SDK configuration without importing platform transports. */
export const buildSdkConfiguration =
  ({
    serviceVersion,
    resourceAttributes,
    getPlatformSpanAttributes,
    appInsights: { make: makeAppInsightsExporter, ...appInsightsBatchOptions },
    makeFileSpanExporter,
    makeFileLogRecordProcessor,
    bypassGovernance,
    localIngestionEndpoint
  }: PlatformSdkOptions) =>
  ({ extensionName, extensionVersion, o11yEndpoint, productFeatureId }: SdkLayerConfig) =>
    spanIdentitySnapshot.pipe(
      Effect.map(getIdentitySnapshot => {
        const fileTracesEnabled = getFileTracesEnabled();
        const transform = (options: BatchSpanProcessorOptions) =>
          new SpanTransformProcessor({ ...options, getIdentitySnapshot, getPlatformSpanAttributes });
        return {
          resource: {
            serviceName: extensionName,
            serviceVersion,
            attributes: {
              'extension.name': extensionName,
              'extension.version': extensionVersion,
              ...resourceAttributes
            }
          },
          spanProcessor: [
            // First and unconditional: redacts during onEnding, before any sink receives the span in onEnd.
            new RedactingSpanProcessor(),
            ...(getConsoleTracesEnabled() ? [transform({ exporter: new ConsoleSpanExporter() })] : []),
            // Re-check telemetry settings per export and construct the delegate only on first enabled export.
            transform({
              ...appInsightsBatchOptions,
              exporter: new GatedSpanExporter({ make: makeAppInsightsExporter, bypassGovernance })
            }),
            // Always present: the router restores the legacy caller's endpoint/PFT even without a host endpoint.
            transform({
              exporter: new GatedSpanExporter({
                // In Node dev/test the local ingestion endpoint diverts uploads to the file server's /o11y route.
                make: () =>
                  new O11yRoutingExporter({
                    makeDefault: o11yEndpoint
                      ? () =>
                          new O11ySpanExporter(extensionName, o11yEndpoint, productFeatureId, localIngestionEndpoint)
                      : undefined,
                    makeLegacy: (endpoint, legacyProductFeatureId, legacyExtensionName) =>
                      new O11ySpanExporter(
                        legacyExtensionName,
                        endpoint,
                        legacyProductFeatureId,
                        localIngestionEndpoint
                      )
                  }),
                o11yEndpoint,
                bypassGovernance
              })
            }),
            ...(getLocalTracesEnabled() ? [transform({ exporter: new OTLPTraceExporter() })] : []),
            ...(fileTracesEnabled ? [transform({ exporter: makeFileSpanExporter() })] : [])
          ],
          loggerMergeWithExisting: true,
          logRecordProcessor: fileTracesEnabled && makeFileLogRecordProcessor ? [makeFileLogRecordProcessor()] : []
        };
      })
    );
