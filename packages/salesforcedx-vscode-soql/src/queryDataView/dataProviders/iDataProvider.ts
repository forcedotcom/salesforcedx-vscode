/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { JsonObject } from '../../json';

export type DataProvider = {
  fileExtension: string;
  documentName: string;
  getFileName: () => string;
  getFileContent: (query: string, data: JsonObject[]) => string;
};
