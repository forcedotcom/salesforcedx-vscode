/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as SoapSchemas from '@salesforce/effect-schemas/apex' with { 'resolution-mode': 'import' };
import { LogCategory, LogCategoryLevel, LogType } from '@salesforce/effect-schemas/apex';
import type { Literals } from 'effect/Schema' with { 'resolution-mode': 'import' };
import * as Schema from 'effect/Schema';
import { toUpperCase } from 'effect/String';

export const LogCategorySchema: typeof SoapSchemas.LogCategory = LogCategory;
export const LogTypeSchema: Literals<readonly Uppercase<typeof SoapSchemas.LogType.Type>[]> = Schema.Literals(
  LogType.literals.map(toUpperCase)
);

/** Cumulative verbosity shared by all DebugLevel categories: FINE includes DEBUG, INFO, WARN, and ERROR. https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/code_setting_debug_log_levels.htm */
export const LogCategoryLevelSchema: Literals<readonly Uppercase<typeof SoapSchemas.LogCategoryLevel.Type>[]> =
  Schema.Literals(LogCategoryLevel.literals.map(toUpperCase));
