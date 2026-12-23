/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { nls } from '../i18n/index.js';
import { createTable, type Row } from '../utils/table.js';

export type TestTableOptions = { showCategory: boolean; detailedCoverage: boolean; color: boolean };

export const formatTestTable = (rows: Row[], title: string, options: TestTableOptions): string =>
  rows.length > 0
    ? createTable(
        rows,
        [
          { key: 'outcome', label: nls.localize('outcomeColHeader') },
          { key: 'name', label: nls.localize('testNameColHeader') },
          ...(options.detailedCoverage ? [{ key: 'coveredClassName', label: nls.localize('classTestedHeader') }] : []),
          ...(options.showCategory ? [{ key: 'category', label: nls.localize('categoryColHeader') }] : []),
          ...(options.detailedCoverage
            ? [{ key: 'coveredClassPercentage', label: nls.localize('percentColHeader') }]
            : []),
          { key: 'runtime', label: nls.localize('runtimeColHeader') }
        ],
        title,
        options.color
      )
    : '';
