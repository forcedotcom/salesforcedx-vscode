/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { DebugCategorySchema } from '../effect/schema/wire/executeAnonymous.js' with {
  'resolution-mode': 'import'
};
import { type ApexDiagnostic } from '../utils/types';

export const LOG_TYPES = ['NONE', 'DEBUGONLY', 'DB', 'PROFILING', 'CALLOUT', 'DETAIL'] as const;
export type LogType = (typeof LOG_TYPES)[number];

export const LOG_CATEGORIES = [
  'Db',
  'Workflow',
  'Validation',
  'Callout',
  'Apex_code',
  'Apex_profiling',
  'Visualforce',
  'System',
  'Wave',
  'Nba',
  'Data_access',
  'All'
] as const;
export type LogCategory = (typeof LOG_CATEGORIES)[number];

export const LOG_CATEGORY_LEVELS = ['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'FINE', 'FINER', 'FINEST'] as const;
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
