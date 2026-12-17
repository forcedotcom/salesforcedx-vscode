/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultRow, ResultSort } from './resultsTypes.js';

export const visibleCoverageCount = 3;
export const compactRunThreshold = 15;
const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const visibleRows = (
  allRows: readonly ResultRow[],
  filterText: string,
  failedOnly: boolean,
  sort: ResultSort
) => {
  const query = filterText.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(query);
  const rows = allRows.filter(
    row =>
      (!failedOnly || row.failed) &&
      (!query || matches(row.name) || matches(row.message ?? '') || row.coverage.some(entry => matches(entry.name)))
  );
  const { column, ascending } = sort;
  if (column === 'outcome' && ascending) return rows;
  return rows.toSorted((a, b) =>
    column === 'name' ? nameOrder.compare(a.name, b.name) * (ascending ? 1 : -1) : Number(a.failed) - Number(b.failed)
  );
};
