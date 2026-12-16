/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { DebugCategorySchema } from '../effect/schema/wire/executeAnonymous.js' with {
  'resolution-mode': 'import'
};
import type * as SoapSchemas from '@salesforce/effect-schemas/apex' with { 'resolution-mode': 'import' };
import {
  LogCategory as SoapLogCategory,
  LogCategoryLevel as SoapLogCategoryLevel,
  LogType as SoapLogType
} from '@salesforce/effect-schemas/apex';
import { toUpperCase } from 'effect/String';
import { type ApexDiagnostic } from '../utils/types';

export const LOG_TYPES: readonly Uppercase<typeof SoapSchemas.LogType.Type>[] = SoapLogType.literals.map(toUpperCase);
export type LogType = (typeof LOG_TYPES)[number];

export const LOG_CATEGORIES: typeof SoapSchemas.LogCategory.literals = SoapLogCategory.literals;
export type LogCategory = (typeof LOG_CATEGORIES)[number];

export const LOG_CATEGORY_LEVELS: readonly Uppercase<typeof SoapSchemas.LogCategoryLevel.Type>[] =
  SoapLogCategoryLevel.literals.map(toUpperCase);
export type LogCategoryLevel = (typeof LOG_CATEGORY_LEVELS)[number];

export type DebugCategory = typeof DebugCategorySchema.Type;

export type ApexExecuteOptions = {
  apexCode: string;
  debugLevel?: LogType;
  debugCategories?: DebugCategory[];
};

export type ExecuteAnonymousResponse = {
  compiled: boolean;
  success: boolean;
  logs?: string;
  diagnostic?: ApexDiagnostic[];
};
