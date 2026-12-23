/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { EffectApexLogGetOptions } from '../effect/schema/logs.js' with { 'resolution-mode': 'import' };
import type { CommonOptions } from '../utils/types';
import type { ApexLogId } from '@salesforce/effect-schemas/ids' with { 'resolution-mode': 'import' };
import type { Readable } from 'node:stream';

type ApexLogOptionFields = Pick<EffectApexLogGetOptions, keyof EffectApexLogGetOptions>;

export type ApexLogGetOptions = CommonOptions & {
  -readonly [K in keyof ApexLogOptionFields]?: ApexLogOptionFields[K];
} & {
  outputDir?: string;
};

export type ApexLogGetStreamOptions = Omit<ApexLogGetOptions, 'outputDir'> & { stream: true; outputDir?: never };

export type LogStreamResult = { logId: typeof ApexLogId.Type; logStream: Readable };

export type LogRecord = {
  readonly Id: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly Application?: string | null;
  readonly DurationMilliseconds?: number | null;
  readonly Location?: string | null;
  readonly LogLength: number;
  readonly LogUserId?: string | null;
  readonly LogUser?: {
    readonly Name?: string | null;
    readonly attributes?: Readonly<Record<string, unknown>>;
  };
  readonly Operation?: string | null;
  readonly Request?: string | null;
  readonly StartTime: string;
  readonly Status: string;
};

export type LogResult = {
  logPath?: string;
  log: string;
};
