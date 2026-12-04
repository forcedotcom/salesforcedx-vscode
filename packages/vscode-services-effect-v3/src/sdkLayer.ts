/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeSdk from '@effect/opentelemetry/NodeSdk';
import * as OtlpLogger from '@effect/opentelemetry/OtlpLogger';
import * as OtlpSerialization from '@effect/opentelemetry/OtlpSerialization';
import type * as WebSdk from '@effect/opentelemetry/WebSdk';
import * as FetchHttpClient from '@effect/platform/FetchHttpClient';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as LogLevel from 'effect/LogLevel';
import type * as vscode from 'vscode';

export { Resource } from '@effect/opentelemetry/Resource';

/** Native objects and plain configuration only; no V4 runnable value crosses this boundary. */
export type SdkConfiguration = Pick<WebSdk.Configuration, 'resource' | 'spanProcessor' | 'logRecordProcessor'> & {
  readonly minimumLogLevel?: LogLevel.Literal;
  readonly localLogsEndpoint?: string;
};

/** The caller's V3 scope owns the native SDK; only OpenTelemetry objects cross from V4. */
export const makeLegacySdkLayerFor =
  <Config extends { extensionName: string; extensionVersion: string }>(host: {
    readonly getSdkLayerConfigFromContext: (context: vscode.ExtensionContext) => Config;
    readonly getSdkConfiguration: (config: Config) => SdkConfiguration;
  }) =>
  (input: Config | vscode.ExtensionContext) => {
    const config = 'extension' in input ? host.getSdkLayerConfigFromContext(input) : input;
    return Layer.unwrapEffect(
      Effect.sync(() => {
        const { minimumLogLevel, localLogsEndpoint, ...configuration } = host.getSdkConfiguration(config);
        const sdk = NodeSdk.layer(() => configuration).pipe(
          Layer.merge(Logger.minimumLogLevel(LogLevel.fromLiteral(minimumLogLevel ?? 'Error')))
        );
        return localLogsEndpoint
          ? sdk.pipe(
              Layer.merge(
                OtlpLogger.layer({
                  url: localLogsEndpoint,
                  resource: { serviceName: config.extensionName, serviceVersion: config.extensionVersion }
                }).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(OtlpSerialization.layerJson))
              )
            )
          : sdk;
      })
    );
  };
