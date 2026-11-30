/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/**
 * Azure has good support for otel in node-sdk, but not browser.
 * So we'll fall back to using CustomEvent (similar to pre-otel, pre-effect telemetry)
 * We want to send spans that have no parent span as CustomEvents, and capture their properties from the span.
 * Additionally, we want to send any failed spans as Exceptions (the parent span may not finish if a child span fails)
 */
import type { AppInsightsWebFilePayload } from './appInsightsWebFilePayload';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import { type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import { TelemetryReporter } from '@vscode/extension-telemetry';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { workspace } from 'vscode';
import { unknownToErrorCause } from '../services/errorCause';
import { DEFAULT_AI_CONNECTION_STRING } from './appInsights';
import { getSpanCreationIdentity } from './spanTransformProcessor';
import {
  convertAttributes,
  getExtensionNameAndVersionAttributes,
  isSpanValidForProductionTelemetry,
  legacyNumericMeasurements,
  telemetrySpanDuration
} from './spanUtils';

const getSpanKindName = (kind: SpanKind): string =>
  Match.value(kind).pipe(
    Match.when(SpanKind.INTERNAL, () => 'INTERNAL'),
    Match.when(SpanKind.SERVER, () => 'SERVER'),
    Match.when(SpanKind.CLIENT, () => 'CLIENT'),
    Match.when(SpanKind.PRODUCER, () => 'PRODUCER'),
    Match.when(SpanKind.CONSUMER, () => 'CONSUMER'),
    Match.orElse(() => 'UNKNOWN')
  );

const telemetryTag = workspace.getConfiguration()?.get<string>('salesforcedx-vscode-core.telemetry-tag');

/**
 * Custom OpenTelemetry span exporter that sends telemetry to Application Insights
 * using the web SDK since @azure/monitor-opentelemetry-exporter doesn't work in browsers.
 *
 * Maps all OpenTelemetry spans to Application Insights Dependencies for consistency
 * with the Node SDK behavior.
 */
export class ApplicationInsightsWebExporter implements SpanExporter {
  private reporter: TelemetryReporter | undefined;

  constructor(private readonly makeReporter = () => new TelemetryReporter(DEFAULT_AI_CONNECTION_STRING)) {}

  private getReporter(): TelemetryReporter {
    return (this.reporter ??= this.makeReporter());
  }

  public export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    void Effect.runPromise(
      Stream.fromIterable(spans).pipe(
        Stream.filter(isSpanValidForProductionTelemetry),
        Stream.mapEffect(span => exportSpan(span, () => this.getReporter()), {
          // Esbuild embeds this development-only telemetry switch.
          // @effect-diagnostics-next-line effect/processEnv:off
          concurrency: process.env.ESBUILD_WEB_LOCAL === '1' ? 'unbounded' : 1
        }),
        Stream.runDrain,
        Effect.map(() => {
          resultCallback({ code: ExportResultCode.SUCCESS });
        })
      )
    );
  }

  public shutdown(): Promise<void> {
    return this.reporter?.dispose() ?? Promise.resolve();
  }
}

const exportSpan = Effect.fn('exportSpan')(function* (span: ReadableSpan, getReporter: () => TelemetryReporter) {
  const success = span.status?.code !== SpanStatusCode.ERROR;

  // Create distributed trace context from OpenTelemetry span context
  const telemetryTrace = {
    traceID: span.spanContext().traceId,
    spanID: span.spanContext().spanId,
    parentID: span.parentSpanContext?.spanId
  };

  const { userId, webUserId } = getSpanCreationIdentity(span);

  const props = {
    ...convertAttributes(span.resource.attributes),
    ...getExtensionNameAndVersionAttributes(span.resource.attributes),
    ...convertAttributes(span.attributes),
    ...telemetryTrace,
    spanKind: getSpanKindName(span.kind),
    telemetryTag,
    startTime: String(span.startTime[0] * 1000 + span.startTime[1] / 1_000_000),
    endTime: String(span.endTime[0] * 1000 + span.endTime[1] / 1_000_000),
    ...(userId ? { userId } : {}),
    ...(webUserId ? { webUserId } : {})
  };

  const measurements = {
    ...legacyNumericMeasurements(span.attributes),
    duration: telemetrySpanDuration(span)
  };

  const send =
    process.env.ESBUILD_WEB_LOCAL === '1'
      ? sendToLocalAppInsightsFile(span.name, success, props, measurements)
      : Effect.try({
          try: () =>
            success
              ? getReporter().sendDangerousTelemetryEvent(span.name, props, measurements)
              : getReporter().sendDangerousTelemetryErrorEvent(span.name, props, measurements),
          catch: error => new AppInsightsWebFileExportError(unknownToErrorCause(error))
        });
  yield* send.pipe(
    Effect.catchTag('AppInsightsWebFileExportError', error =>
      Console.error('❌ Failed to send dangerous telemetry:', JSON.stringify(error.cause))
    )
  );
});

// Local-dev sink: POST the App Insights payload to the span file server instead of Azure (ESBUILD_WEB_LOCAL).
// Shares the Node divert /v2.1/track endpoint; the server sorts web events from Breeze envelopes by shape.
const APP_INSIGHTS_WEB_FILE_SERVER_URL = 'http://localhost:3003/v2.1/track';

class AppInsightsWebFileExportError extends Schema.TaggedError<AppInsightsWebFileExportError>()(
  'AppInsightsWebFileExportError',
  { message: Schema.String, cause: Schema.Unknown }
) {}

// Use the browser fetch implementation with an absolute URL; Effect HttpClient fails from blob workers.
const postLocalAppInsightsFile = (payload: typeof AppInsightsWebFilePayload.Type) =>
  // @effect-diagnostics-next-line effect/globalFetch:off
  globalThis.fetch(APP_INSIGHTS_WEB_FILE_SERVER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

const sendToLocalAppInsightsFile = (
  name: string,
  success: boolean,
  properties: Record<string, string | undefined>,
  measurements: Record<string, number>
) =>
  Effect.tryPromise({
    try: () =>
      postLocalAppInsightsFile({ name, eventType: success ? 'event' : 'errorEvent', properties, measurements }),
    catch: error => new AppInsightsWebFileExportError(unknownToErrorCause(error))
  }).pipe(
    Effect.ignore, // server optional in local dev
    Effect.withTracerEnabled(false)
  );
