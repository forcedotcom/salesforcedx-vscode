/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as SoapSchemas from '@salesforce/effect-schemas/apex' with { 'resolution-mode': 'import' };
import { LogCategory, LogType } from '@salesforce/effect-schemas/apex';
import type * as ToolingSchemas from '@salesforce/effect-schemas/api/toolingRest' with { 'resolution-mode': 'import' };
import { LogCategoryLevel } from '@salesforce/effect-schemas/api/toolingRest';
import type { Literals } from 'effect/Schema' with { 'resolution-mode': 'import' };
import * as Schema from 'effect/Schema';
import { toUpperCase } from 'effect/String';

export const LogCategorySchema: typeof SoapSchemas.LogCategory = LogCategory;
export const LogTypeSchema: Literals<readonly Uppercase<typeof SoapSchemas.LogType.Type>[]> = Schema.Literals(
  LogType.literals.map(toUpperCase)
);

/** Keep the public Apex logging levels in their existing order. */
export const LogCategoryLevelSchema: Literals<
  readonly Exclude<typeof ToolingSchemas.LogCategoryLevel.Type, 'INTERNAL'>[]
> = LogCategoryLevel.pick(['NONE', 'FINEST', 'FINER', 'FINE', 'DEBUG', 'INFO', 'WARN', 'ERROR']);
