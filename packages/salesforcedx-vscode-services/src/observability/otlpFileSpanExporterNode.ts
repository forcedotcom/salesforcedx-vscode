/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/* eslint-disable no-restricted-imports -- Node-only exporter, not used in web bundle */
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import { type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import { Global } from '@salesforce/core/global';
import * as DateTime from 'effect/DateTime';
// Synchronous exporter callbacks/getOtlpFilePath must finish disk writes before returning.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { appendFileSync, mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { nativePath } from '../vscode/uriUtils';
import { serializeSpanOtlp } from './spanUtils';

const SPANS_DIR = nativePath.join(Global.SF_DIR, 'vscode-spans');

// eslint-disable-next-line functional/no-let -- lazily initialized shared path
let sharedFilePath: string | undefined;

export const getOtlpFilePath = (): string => {
  if (!sharedFilePath) {
    mkdirSync(SPANS_DIR, { recursive: true });
    const timestamp = DateTime.nowUnsafe().pipe(DateTime.formatIso).replaceAll(/[:.]/g, '-');
    sharedFilePath = nativePath.join(SPANS_DIR, `${timestamp}.jsonl`);
  }
  return sharedFilePath;
};

/** Span exporter that writes normalized OTLP spans (one per line) to ~/.sf/vscode-spans/otlp-{timestamp}.jsonl */
export class OtlpFileSpanExporterNode implements SpanExporter {
  private readonly env = { hostname: hostname(), processId: String(process.pid) };

  public export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    if (spans.length === 0) {
      resultCallback({ code: ExportResultCode.SUCCESS });
      return;
    }

    const result: ExportResult = (() => {
      // eslint-disable-next-line functional/no-try-statements -- sync fs op, no Effect in exporter
      try {
        const lines = spans.map(span => serializeSpanOtlp(span, this.env)).join('\n');
        appendFileSync(getOtlpFilePath(), `${lines}\n`);
        return { code: ExportResultCode.SUCCESS };
      } catch (error) {
        return { code: ExportResultCode.FAILED, error };
      }
    })();
    resultCallback(result);
  }

  // eslint-disable-next-line class-methods-use-this -- SpanExporter interface requires shutdown
  public shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
