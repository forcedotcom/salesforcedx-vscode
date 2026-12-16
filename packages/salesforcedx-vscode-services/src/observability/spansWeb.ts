/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as WebSdk from '@effect/opentelemetry/WebSdk';
import type { SdkLayerConfig } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import { ApplicationInsightsWebExporter } from './applicationInsightsWebExporter';
import { OtlpFileSpanExporterWeb } from './otlpFileSpanExporterWeb';
import { buildSdkConfiguration } from './spanSdkConfiguration';

/** Plain OpenTelemetry configuration shared by the native V3 and V4 SDK layers. */
export const sdkConfigurationFor = Effect.fn('webSdkConfigurationFor')((input: SdkLayerConfig) =>
  buildSdkConfiguration({
    //manually bump this to cause rebuilds/bust cache
    serviceVersion: '2026-03-10T10:38.004Z',
    resourceAttributes: {
      'service.environment': 'vscode-extension',
      'service.platform': 'web'
    },
    appInsights: { make: () => new ApplicationInsightsWebExporter() },
    makeFileSpanExporter: () => new OtlpFileSpanExporterWeb(),
    // Esbuild replaces this development-only switch with a literal, not runtime configuration.
    // @effect-diagnostics-next-line processEnv:off
    bypassGovernance: process.env.ESBUILD_WEB_LOCAL === '1'
  })(input)
);

export const makeSdkLayer = (input: SdkLayerConfig) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* sdkConfigurationFor(input);
      const flusher = yield* OtlpExporter.Flusher;
      return WebSdk.layer(() => config).pipe(
        Layer.provideMerge(
          Layer.effectDiscard(
            flusher.register(
              Effect.promise(async () => {
                await Promise.all(config.spanProcessor.map(processor => processor.forceFlush()));
              })
            )
          )
        )
      );
    })
  ).pipe(Layer.provideMerge(OtlpExporter.layerFlusher));
