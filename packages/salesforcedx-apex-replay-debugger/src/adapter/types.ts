/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type LineBreakpointInfo } from '@salesforce/salesforcedx-utils';
import type { DebugProtocol } from '@vscode/debugprotocol';
import * as Schema from 'effect/Schema';
import { type ApexExecutionOverlayResultCommandSuccess } from '../commands/apexExecutionOverlayResultCommand';

export type TraceCategory = 'all' | 'protocol' | 'logfile' | 'launch' | 'breakpoints';
export type Step = 'Over' | 'In' | 'Out' | 'Run';
export type ScopeType = 'local' | 'static' | 'global';

export const SourceUriMappingSchema = Schema.Record(Schema.String, Schema.String);
export const LineBreakpointInfoSchema = Schema.Struct({
  uri: Schema.String,
  typeref: Schema.String,
  lines: Schema.Array(Schema.Number)
});

/** Overlay-result fetch outcome for a single heap dump, resolved host-side and passed to the adapter. */
export type HeapDumpResult = { heapDumpId: string } & (
  | { success: ApexExecutionOverlayResultCommandSuccess }
  | { error: string }
);

export type LaunchRequestArguments = DebugProtocol.LaunchRequestArguments & {
  logFileContents: string; // File contents (for web compatibility)
  logFilePath: string;
  logFileName: string;
  stopOnEntry?: boolean | true;
  trace?: boolean | string;
  lineBreakpointInfo?: LineBreakpointInfo[];
  heapDumpResults?: HeapDumpResult[];
  /** Source URI mappings resolved host-side, independent of breakpoint-line metadata. */
  sourceUriMapping?: typeof SourceUriMappingSchema.Type;
} & (
    | {
        /** Path to Anonymous Apex script file. When set, frame lines use script line numbers directly; otherwise they map via debug log. */
        anonApexFilePath: string;
        /** 0-based line offset into anonApexFilePath where the executed selection starts. Added to script line numbers so breakpoints align with the source file. */
        anonApexLineOffset?: number;
      }
    | { anonApexFilePath?: never; anonApexLineOffset?: never }
  );
