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
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as Match from 'effect/Match';
import * as Stream from 'effect/Stream';
import { workspace } from 'vscode';
import { unknownToErrorCause } from '../core/shared';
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

type SendSpan<R> = (payload: typeof AppInsightsWebFilePayload.Type) => Effect.Effect<void, never, R>;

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
    const exportBatch = <R>(send: SendSpan<R>, concurrency: 1 | 'unbounded') =>
      Stream.fromIterable(spans).pipe(
        Stream.filter(isSpanValidForProductionTelemetry),
        Stream.mapEffect(exportSpan(send), { concurrency }),
        Stream.runDrain,
        Effect.map(() => {
          resultCallback({ code: ExportResultCode.SUCCESS });
        })
      );

    // Esbuild embeds this development-only telemetry switch.
    // @effect-diagnostics-next-line processEnv:off
    if (process.env.ESBUILD_WEB_LOCAL === '1') {
      Effect.runFork(exportBatch(sendToLocalAppInsightsFile, 'unbounded').pipe(Effect.provide(FetchHttpClient.layer)));
      return;
    }

    const sendToReporter = sendToApplicationInsights(() => this.getReporter());
    Effect.runFork(exportBatch(sendToReporter, 1));
  }

  public shutdown(): Promise<void> {
    return this.reporter?.dispose() ?? Promise.resolve();
  }
}

const exportSpan = <R>(send: SendSpan<R>) =>
  Effect.fn('exportSpan')(function* (span: ReadableSpan) {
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

    yield* send({ name: span.name, eventType: success ? 'event' : 'errorEvent', properties: props, measurements });
  });

const sendToApplicationInsights =
  (getReporter: () => TelemetryReporter): SendSpan<never> =>
  ({ name, eventType, properties, measurements }) =>
    Effect.try(() =>
      eventType === 'event'
        ? getReporter().sendDangerousTelemetryEvent(name, properties, measurements)
        : getReporter().sendDangerousTelemetryErrorEvent(name, properties, measurements)
    ).pipe(
      Effect.catchTag('UnknownError', error =>
        Console.error('❌ Failed to send dangerous telemetry:', JSON.stringify(unknownToErrorCause(error.cause).cause))
      )
    );

// Local-dev sink: POST the App Insights payload to the span file server instead of Azure (ESBUILD_WEB_LOCAL).
// Shares the Node divert /v2.1/track endpoint; the server sorts web events from Breeze envelopes by shape.
const APP_INSIGHTS_WEB_FILE_SERVER_URL = 'http://localhost:3003/v2.1/track';

const sendToLocalAppInsightsFile: SendSpan<HttpClient.HttpClient> = payload =>
  HttpClientRequest.post(APP_INSIGHTS_WEB_FILE_SERVER_URL).pipe(
    HttpClientRequest.bodyJson(payload),
    Effect.flatMap(HttpClient.execute),
    Effect.ignore, // server optional in local dev
    Effect.withTracerEnabled(false)
  );
