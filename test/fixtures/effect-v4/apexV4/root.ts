/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type ExecuteService, type ExecuteAnonymousResponse } from '@salesforce/apex-node';

export type {
  ApexTestOutcome,
  MarkdownTextReporterOptions,
  OutputFormat,
  TestCategory,
  TestLevel,
  TestSortOrder
} from '@salesforce/apex-node';

export const consumePromise = (service: ExecuteService): Promise<ExecuteAnonymousResponse> =>
  service.executeAnonymous({ apexCode: 'System.debug(1);' });
