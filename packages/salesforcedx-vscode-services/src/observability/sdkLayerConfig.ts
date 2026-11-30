/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import type * as vscode from 'vscode';
import { type ExtensionContext, ExtensionMode } from 'vscode';
import { DEFAULT_AI_CONNECTION_STRING } from './appInsights';

export type SdkLayerConfig = {
  extensionName: string;
  extensionVersion: string;
  o11yEndpoint?: string;
  productFeatureId?: string;
  enableCustomEventsFromSpans?: boolean;
  /**
   * Full Azure Monitor connection string for the OTEL path.
   * Expected format: "InstrumentationKey=...;IngestionEndpoint=..."
   * Resolved from packageJSON: otelConnectionString preferred over aiKey (normalized),
   * falling back to DEFAULT_AI_CONNECTION_STRING.
   */
  connectionString?: string;
  /**
   * Dev/test only: local HTTP endpoint to divert App Insights envelopes to instead of Azure.
   * When set, NodeSdkLayerFor uses LocalDivertTraceExporter to POST envelopes here over plain HTTP.
   * The connection string is left pristine (the Azure SDK force-upgrades http→https, so the
   * endpoint cannot be carried inside it). Undefined in production = normal Azure export.
   */
  localIngestionEndpoint?: string;
};

/**
 * Resolves the OTEL connection string from packageJSON with precedence:
 * 1. otelConnectionString — dedicated OTEL field, full format, used as-is
 * 2. aiKey — legacy field; normalized from bare UUID to InstrumentationKey= format if needed
 * 3. fallback — callers pass their default (span layers: services default; legacy sender: ec3632 key)
 */
export const resolveConnectionString = (
  packageJSON: Pick<ExtensionPackageJSON, 'otelConnectionString' | 'aiKey'> | undefined,
  fallback: string
): string => {
  const otelConnectionString = packageJSON?.otelConnectionString;
  if (otelConnectionString) return otelConnectionString;
  const aiKey = packageJSON?.aiKey;
  if (!aiKey) return fallback;
  return aiKey.includes('InstrumentationKey=') ? aiKey : `InstrumentationKey=${aiKey}`;
};

/** Span file server's /v2.1/track endpoint — default local sink for dev/test telemetry. */
const DEFAULT_LOCAL_INGESTION_ENDPOINT = 'http://localhost:3003';

const isLoopbackHttpEndpoint = (endpoint: string | undefined): endpoint is string => {
  if (!endpoint || !URL.canParse(endpoint)) return false;

  const { hostname, protocol } = new URL(endpoint);
  return (
    (protocol === 'http:' || protocol === 'https:') &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
  );
};

/**
 * Resolve the dev/test local divert endpoint (App Insights envelopes go here instead of Azure):
 * 1. SF_OTEL_INGESTION_ENDPOINT env var (explicit override, e.g. a custom port)
 * 2. localhost:3003 when in Development/Test extension mode (dev mode implies local divert)
 * 3. undefined — normal Azure export (production)
 *
 * Node-only: the web exporter targets a hard-coded connection string and cannot be diverted.
 */
const resolveLocalIngestionEndpoint = (isDevOrTest: boolean): string | undefined => {
  const configured = Config.string('SF_OTEL_INGESTION_ENDPOINT').pipe(Config.withDefault(undefined), Effect.runSync);
  return isDevOrTest ? (isLoopbackHttpEndpoint(configured) ? configured : DEFAULT_LOCAL_INGESTION_ENDPOINT) : undefined;
};

type ExtensionPackageJSON = {
  name: string;
  version: string;
  o11yUploadEndpoint?: string;
  productFeatureId?: string;
  enableCustomEventsFromSpans?: boolean;
  otelConnectionString?: string;
  aiKey?: string;
};

export const getSdkLayerConfigFromPackageJSON = (
  packageJSON: ExtensionPackageJSON,
  isDevOrTest = false
): SdkLayerConfig => {
  const o11yEndpoint = isDevOrTest
    ? Config.string('O11Y_ENDPOINT').pipe(Config.withDefault(undefined), Effect.runSync)
    : undefined;
  return {
    extensionName: packageJSON.name,
    extensionVersion: packageJSON.version,
    o11yEndpoint: isLoopbackHttpEndpoint(o11yEndpoint) ? o11yEndpoint : packageJSON?.o11yUploadEndpoint,
    productFeatureId: packageJSON?.productFeatureId,
    enableCustomEventsFromSpans: packageJSON?.enableCustomEventsFromSpans,
    connectionString: resolveConnectionString(packageJSON, DEFAULT_AI_CONNECTION_STRING),
    localIngestionEndpoint: resolveLocalIngestionEndpoint(isDevOrTest)
  };
};

export const getSdkLayerConfigFromContext = (context: ExtensionContext): SdkLayerConfig =>
  getSdkLayerConfigFromPackageJSON(
    context.extension.packageJSON,
    context.extensionMode === ExtensionMode.Development || context.extensionMode === ExtensionMode.Test
  );
export const isExtensionContext = (input: SdkLayerConfig | vscode.ExtensionContext): input is vscode.ExtensionContext =>
  'extension' in input;
