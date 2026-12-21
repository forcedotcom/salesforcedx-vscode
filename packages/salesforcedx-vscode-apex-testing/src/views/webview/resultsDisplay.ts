/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultRow, ResultSort } from './resultsTypes.js';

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
  const direction = ascending ? 1 : -1;
  return rows.toSorted((a, b) => {
    if (column === 'coverage') return (a.lowCoverageCount - b.lowCoverageCount) * direction;
    if (column === 'name') return nameOrder.compare(a.name, b.name) * direction;
    if (column === 'runtime') return (a.runtimeMs - b.runtimeMs) * direction;
    return Number(a.failed) - Number(b.failed);
  });
};
