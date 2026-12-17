/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ExecuteAnonymousOptions } from '../effect/schema/executeAnonymous.js' with {
  'resolution-mode': 'import'
};
import type * as Logging from '../effect/schema/logging.js' with { 'resolution-mode': 'import' };
import type { DebugCategorySchema } from '../effect/schema/wire/executeAnonymous.js' with {
  'resolution-mode': 'import'
};
import type { Mutable } from 'effect/Types' with { 'resolution-mode': 'import' };
import { LogCategoryLevelSchema, LogCategorySchema, LogTypeSchema } from '../effect/schema/logging.js';
import { type ApexDiagnostic } from '../utils/types';

export const LOG_TYPES: typeof Logging.LogTypeSchema.literals = LogTypeSchema.literals;
export type LogType = typeof Logging.LogTypeSchema.Type;

export const LOG_CATEGORIES: typeof Logging.LogCategorySchema.literals = LogCategorySchema.literals;
export type LogCategory = typeof Logging.LogCategorySchema.Type;

export const LOG_CATEGORY_LEVELS: typeof Logging.LogCategoryLevelSchema.literals = LogCategoryLevelSchema.literals;
export type LogCategoryLevel = typeof Logging.LogCategoryLevelSchema.Type;

export type DebugCategory = typeof DebugCategorySchema.Type;

export type ApexExecuteOptions = {
  -readonly [Key in keyof ExecuteAnonymousOptions]: Mutable<Required<ExecuteAnonymousOptions>[Key]>;
};

export type ExecuteAnonymousResponse = {
  compiled: boolean;
  success: boolean;
  logs?: string;
  diagnostic?: ApexDiagnostic[];
};
