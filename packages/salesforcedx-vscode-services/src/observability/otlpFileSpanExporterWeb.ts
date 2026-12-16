/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import { type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import * as Schema from 'effect/Schema';
import { exportResultFromHttpStatus } from './httpExportResult';
import { runOnServicesRuntime } from './redactingConsoleLogger';
import { serializeSpanOtlp } from './spanUtils';

const OTLP_SPAN_FILE_SERVER_URL = 'http://localhost:3003/otlp-spans';

const localExportFailureLogged = { logged: false };

class OtlpSpanExportError extends Schema.TaggedError<OtlpSpanExportError>()('OtlpSpanExportError', {
  message: Schema.String,
  cause: Schema.Unknown
}) {}

const reportExportFailure = (resultCallback: (result: ExportResult) => void) => (error: Error) => {
  const reportFailure = Effect.sync(() => resultCallback({ code: ExportResultCode.FAILED, error }));
  if (localExportFailureLogged.logged) return reportFailure;

  localExportFailureLogged.logged = true;
  return Effect.logWarning('Local span export failed at localhost:3003 — check spans:server and span payloads').pipe(
    runOnServicesRuntime,
    Effect.andThen(reportFailure)
  );
};

/** Span exporter that POSTs normalized OTLP span lines to local span file server (port 3003). */
export class OtlpFileSpanExporterWeb implements SpanExporter {
  // eslint-disable-next-line class-methods-use-this -- SpanExporter interface requires export
  public export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    if (spans.length === 0) {
      resultCallback({ code: ExportResultCode.SUCCESS });
      return;
    }

    const onFailure = reportExportFailure(resultCallback);
    Effect.runFork(
      Effect.try({
        try: () => spans.map(span => serializeSpanOtlp(span)),
        catch: cause =>
          new OtlpSpanExportError({
            message: 'Failed to serialize local OTLP spans',
            cause
          })
      }).pipe(
        Effect.flatMap(lines =>
          HttpClientRequest.post(OTLP_SPAN_FILE_SERVER_URL).pipe(HttpClientRequest.bodyJson({ lines }))
        ),
        Effect.flatMap(HttpClient.execute),
        Effect.map(res => resultCallback(exportResultFromHttpStatus(res.status, status => `HTTP ${status}`))),
        Effect.catchTags({
          OtlpSpanExportError: onFailure,
          HttpBodyError: onFailure,
          HttpClientError: onFailure
        }),
        Effect.withTracerEnabled(false),
        Effect.provide(FetchHttpClient.layer)
      )
    );
  }

  // eslint-disable-next-line class-methods-use-this -- SpanExporter interface requires shutdown
  public shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
