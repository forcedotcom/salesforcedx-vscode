/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import type * as LogLevel from 'effect/LogLevel';
import * as vscode from 'vscode';
import { SALESFORCE_DX_SECTION } from '../constants';

/**
 * Get local traces enabled setting.  Sends traces to a locally running docker container.
 * See setting description for how to use
 */
export const getLocalTracesEnabled = (): boolean =>
  getOptionalBooleanConfiguration(SALESFORCE_DX_SECTION)('enableLocalTraces');

/** Unlike OTLPTraceExporter, the Effect logger requires the complete logs URL. */
export const getLocalLogsEndpoint = (): string =>
  `${Config.String('OTEL_EXPORTER_OTLP_ENDPOINT').pipe(Config.withDefault('http://localhost:4318'), Effect.runSync)}/v1/logs`;

/** export spans/traces to console (browser or nodejs) */
export const getConsoleTracesEnabled = (): boolean =>
  getOptionalBooleanConfiguration(SALESFORCE_DX_SECTION)('enableConsoleTraces');

/** Export all spans in OTLP JSON format to ~/.sf/vscode-spans/ for Grafana import (support troubleshooting). */
export const getFileTracesEnabled = (): boolean =>
  getOptionalBooleanConfiguration(SALESFORCE_DX_SECTION)('enableFileTraces');

/** Resolve the minimum Effect log level from the VS Code setting, falling back to SF_LOG_LEVEL env var. */
export const getLogLevel = (): LogLevel.LogLevel => {
  const sfLogLevel = Config.String('SF_LOG_LEVEL').pipe(Config.withDefault('error'), Effect.runSync);
  const fallback = sfLogLevel === 'fatal' ? 'error' : sfLogLevel;
  const raw = getOptionalStringConfiguration(SALESFORCE_DX_SECTION)('logLevel') ?? fallback;
  return mapSfLogLevel(raw);
};

const mapSfLogLevel = (level: string): LogLevel.LogLevel => {
  switch (level.toLowerCase()) {
    case 'trace':
      return 'Trace';
    case 'debug':
      return 'Debug';
    case 'info':
      return 'Info';
    case 'warn':
    case 'warning':
      return 'Warn';
    case 'error':
    case 'fatal':
      return 'Error';
    default:
      return 'Info';
  }
};

const getOptionalBooleanConfiguration =
  (section: string) =>
  (configName: string): boolean => {
    // eslint-disable-next-line functional/no-try-statements
    try {
      const config = vscode.workspace.getConfiguration(section);
      return config.get(configName) ?? false;
    } catch {
      // Return false during tests or when VS Code API is not available
      return false;
    }
  };

const getOptionalStringConfiguration =
  (section: string) =>
  (configName: string): string | undefined => {
    // eslint-disable-next-line functional/no-try-statements
    try {
      const config = vscode.workspace.getConfiguration(section);
      return config.get<string>(configName);
    } catch {
      return undefined;
    }
  };
