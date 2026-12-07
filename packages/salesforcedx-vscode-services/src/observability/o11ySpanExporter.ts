/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { SpanStatusCode } from '@opentelemetry/api';
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import { type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import { O11yService } from '@salesforce/o11y-reporter';
import { ConnectionService } from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientRequest from 'effect/http/HttpClientRequest';
import { isError, isString } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { unknownToErrorCause } from '../core/shared';
import { getServicesRuntime, isServicesRuntimeReady } from '../servicesRuntime';
import { exportResultFromHttpStatus } from './httpExportResult';
import { makeLocalHttpRuntime } from './localHttpRuntime';
import { runOnServicesRuntime } from './redactingConsoleLogger';
import { getSpanCreationIdentity } from './spanTransformProcessor';
import {
  convertAttributes,
  getExtensionNameAndVersionAttributes,
  isSpanValidForProductionTelemetry,
  legacyNumericMeasurements,
  telemetrySpanDuration
} from './spanUtils';

const getTelemetryConnection = Effect.fn('O11ySpanExporter.getConnection', {
  root: true,
  attributes: { telemetryIgnore: true }
})(function* () {
  return yield* ConnectionService.use(service => service.getConnection());
});

// o11y_schema is ESM-only; load via dynamic import() so it works when this package is required as CJS
const pdpEventSchemaCache: { promise: Promise<Record<string, unknown>> | null } = {
  promise: null
};
const getPdpEventSchema = async (): Promise<Record<string, unknown>> => {
  // @ts-ignore - o11y_schema has no types
  pdpEventSchemaCache.promise ??= import('o11y_schema/sf_pdp').then(m => m.pdpEventSchema);
  return pdpEventSchemaCache.promise;
};
// Run via shared runtime, not a new per-call connection layer.
// Fails fast if runtime unpublished. MUST NOT retry: SDK layer built before setServicesRuntime runs,
// blocking would deadlock activation. Early spans stay buffered; post-activation autobatch uploads them.
const getConnection = () =>
  Effect.runPromise(
    getServicesRuntime().pipe(
      Effect.flatMap(runtime => Effect.promise(() => runtime.runPromise(getTelemetryConnection())))
    )
  );

class O11yExportError extends Schema.TaggedError<O11yExportError>()('O11yExportError', {
  message: Schema.String,
  cause: Schema.instanceOf(Error)
}) {}

/** Build the O11y event payload for a span — the exact shape passed to o11yService.logEvent. */
export const toO11yEvent = (span: ReadableSpan, identity: { userId?: string; cliId?: string; webUserId?: string }) => ({
  name: span.name,
  success: span.status?.code !== SpanStatusCode.ERROR,
  properties: {
    ...convertAttributes(span.resource.attributes),
    ...getExtensionNameAndVersionAttributes(span.resource.attributes),
    ...convertAttributes(span.attributes),
    traceID: span.spanContext().traceId,
    spanID: span.spanContext().spanId,
    parentID: span.parentSpanContext?.spanId,
    ...(identity.userId ? { userId: identity.userId } : {}),
    ...(identity.cliId ? { cliId: identity.cliId } : {}),
    ...(identity.webUserId ? { webUserId: identity.webUserId } : {})
  },
  measurements: { ...legacyNumericMeasurements(span.attributes), duration: telemetrySpanDuration(span) }
});

export const DEFAULT_PFT_EVENT_NAME = 'vscodeExtension.executed';
/** Optional span attribute overriding the PFT eventName (e.g. per-action names for PDP dashboards). */
export const PFT_EVENT_NAME_ATTR = 'pftEventName';

/** Build the PFT (pdp schema) event for a command span, or undefined when the span isn't a command. */
export const toPftEvent =
  (productFeatureId: string) =>
  (span: ReadableSpan, identity: { orgId?: string; devHubOrgId?: string }, extName: string) => {
    const command = span.attributes['command'];
    if (!isString(command)) return undefined;
    const override = span.attributes[PFT_EVENT_NAME_ATTR];
    return {
      eventName: isString(override) && override.trim().length > 0 ? override.trim() : DEFAULT_PFT_EVENT_NAME,
      productFeatureId,
      contextName: 'orgId::devhubId',
      contextValue: `${identity.orgId}::${identity.devHubOrgId}`,
      componentId: `${extName}.${command}`
    };
  };

/**
 * OpenTelemetry span exporter that sends spans to O11y using @salesforce/o11y-reporter.
 * Only exports top-level spans to avoid noise.
 */
export class O11ySpanExporter implements SpanExporter {
  private o11yService: O11yService;
  private readonly localHttpRuntime = makeLocalHttpRuntime();
  private initialized = false;
  private initPromise: Promise<void> | undefined;

  constructor(
    private extensionName: string,
    private endpoint: string,
    private productFeatureId?: string,
    // Dev/test only: when set, O11y events are POSTed to `${localIngestionEndpoint}/o11y` (the span
    // file server) instead of uploaded to O11y. Mirrors the App Insights local divert so both
    // pipelines are inspectable locally. The real o11y-reporter upload goes THROUGH the org connection
    // (getConnectionMethod().requestPost), so it can't be diverted by endpoint alone — we short-circuit
    // logEvent here instead. See sdkLayerConfig.resolveLocalIngestionEndpoint.
    private localIngestionEndpoint?: string
  ) {
    this.o11yService = O11yService.getInstance(extensionName);
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = (async () => {
      await this.o11yService.initialize(this.extensionName, this.endpoint, getConnection);
      this.o11yService.enableAutoBatching({ flushInterval: 30_000, enableShutdownHook: true });
      this.initialized = true;
    })();
    return this.initPromise;
  }

  public export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    // Dev/test local divert: POST the same event payloads to the span file server's /o11y route instead
    // of uploading through the org connection. Skips ensureInitialized() (which needs the connection).
    if (this.localIngestionEndpoint) {
      void this.exportLocal(spans, resultCallback);
      return;
    }
    void Effect.tryPromise({
      try: async () => {
        await this.ensureInitialized();
        const pdpEventSchema = await getPdpEventSchema();
        spans.filter(isSpanValidForProductionTelemetry).forEach(span => {
          const identity = getSpanCreationIdentity(span);
          const { success, properties: props, measurements } = toO11yEvent(span, identity);

          if (success) {
            this.o11yService.logEvent({
              name: span.name,
              properties: props,
              measurements
            });
          } else {
            const error = new Error(span.status.message ?? 'Span failed');
            error.name = span.name;
            error.stack = 'DEPRECATED';
            this.o11yService.logEvent({
              exception: error,
              properties: props,
              measurements
            });
          }

          // PFT for new extensions
          const pftEvent = this.productFeatureId
            ? toPftEvent(this.productFeatureId)(span, identity, String(props['common.extname']))
            : undefined;
          if (pftEvent) {
            this.o11yService.logEventWithSchema(pftEvent, pdpEventSchema);
          }
        });
        resultCallback({ code: ExportResultCode.SUCCESS });
      },
      catch: err => new O11yExportError(unknownToErrorCause(err))
    }).pipe(
      Effect.catchTag('O11yExportError', err =>
        Effect.logError('O11ySpanExporter export failed:', Cause.fail(err.cause)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              resultCallback({
                code: ExportResultCode.FAILED,
                error: err.cause
              });
            })
          )
        )
      ),
      runOnServicesRuntime,
      Effect.runPromise
    );
  }

  /** Dev/test: POST valid spans' O11y event payloads to the span file server's /o11y route. */
  private async exportLocal(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): Promise<void> {
    const valid = spans.filter(isSpanValidForProductionTelemetry);
    if (valid.length === 0) {
      resultCallback({ code: ExportResultCode.SUCCESS });
      return;
    }
    // PFT (pdp schema) events are tagged `schema: 'pdp'` so they're distinguishable from regular O11y events
    const events = valid.flatMap(span => {
      const identity = getSpanCreationIdentity(span);
      const event = toO11yEvent(span, identity);
      const pftEvent = this.productFeatureId
        ? toPftEvent(this.productFeatureId)(span, identity, String(event.properties['common.extname']))
        : undefined;
      return pftEvent ? [event, { schema: 'pdp', ...pftEvent }] : [event];
    });
    await this.localHttpRuntime.runPromise(
      HttpClientRequest.post(`${this.localIngestionEndpoint!.replace(/\/$/, '')}/o11y`).pipe(
        HttpClientRequest.bodyJson({ extensionName: this.extensionName, events }),
        Effect.flatMap(HttpClient.execute),
        Effect.map(res => exportResultFromHttpStatus(res.status, status => `local /o11y responded ${status}`)),
        Effect.catchTag(['HttpClientError', 'HttpBodyError'], error => {
          const result = {
            code: ExportResultCode.FAILED,
            error: isError(error) ? error : new Error(String(error))
          };
          return Effect.logError('O11ySpanExporter local divert failed:', Cause.fail(error)).pipe(
            runOnServicesRuntime,
            Effect.ignore,
            Effect.andThen(Effect.succeed(result))
          );
        }),
        Effect.tap(result => Effect.sync(() => resultCallback(result))),
        Effect.withTracerEnabled(false)
      )
    );
  }

  public shutdown(): Promise<void> {
    return this.forceFlush().finally(() => this.localHttpRuntime.dispose());
  }

  public forceFlush(): Promise<void> {
    // Activation calls the shared Flusher before closing connection admission; shutdown is a final fallback.
    return this.localIngestionEndpoint || !isServicesRuntimeReady() ? Promise.resolve() : this.o11yService.forceFlush();
  }
}
