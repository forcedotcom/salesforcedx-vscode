/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ApexExecuteOptions, DebugCategory, ExecuteService, ExecuteAnonymousResponse } from '@salesforce/apex-node';

export type {
  ApexTestOutcome,
  MarkdownTextReporterOptions,
  OutputFormat,
  TestCategory,
  TestLevel,
  TestSortOrder
} from '@salesforce/apex-node';

export const consumePromise = (service: ExecuteService): Promise<ExecuteAnonymousResponse> => {
  const options: ApexExecuteOptions = { apexCode: 'System.debug(0);' };
  options.apexCode = 'System.debug(1);';
  options.debugLevel = 'DETAIL';
  options.debugCategories = [{ category: 'Apex_code', level: 'DEBUG' }];
  const categories: DebugCategory[] = options.debugCategories;
  categories.push({ category: 'System', level: 'INFO' });
  return service.executeAnonymous(options);
};
