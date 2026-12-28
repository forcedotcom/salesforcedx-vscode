/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { isNonEmpty } from 'effect/String';

type Cell = string | number | boolean | { text: string; ansiStyle: string };

export type Row = {
  [column: string]: Cell;
};

export type Column = {
  key: string;
  label: string;
};

const COLUMN_SEPARATOR = '  ';
const COLUMN_FILLER = ' ';
const HEADER_FILLER = '─';

/** Creates a formatted table from rows and columns. */
export const createTable = (rows: Row[], cols: Column[], title?: string, color = false): string => {
  const maxColWidths = calculateMaxColumnWidths(rows, cols);

  const columnsToDisplay = cols.filter(col => maxColWidths.has(col.key));
  const headerRow = columnsToDisplay
    .map(col => fillColumn(col.label || col.key, maxColWidths.get(col.key)!, COLUMN_FILLER))
    .join(COLUMN_SEPARATOR);
  const headerSeparatorRow = columnsToDisplay
    .map(col => fillColumn('', maxColWidths.get(col.key)!, HEADER_FILLER))
    .join(COLUMN_SEPARATOR);

  return [
    title ? `=== ${title}` : '',
    headerRow,
    headerSeparatorRow,
    ...rows.map(row => createTableRow(row, columnsToDisplay, maxColWidths, color))
  ]
    .filter(isNonEmpty)
    .concat(['']) // empty row for spacing
    .join('\n');
};

const fillColumn = (label: string, width: number, filler: string): string => label.padEnd(width, filler);

const calculateMaxColumnWidths = (rows: Row[], cols: Column[]): Map<string, number> =>
  new Map(cols.map(col => [col.key, calculateMaxColumnWidth(rows, col)]));

const cellLines = (cell: Cell | undefined): string[] =>
  (typeof cell === 'object' ? cell.text : String(cell ?? '')).split(/\r\n|\r|\n/);

const calculateMaxColumnWidth = (rows: Row[], col: Column): number =>
  Math.max(
    (col.label || col.key).length,
    ...rows.map(row => Math.max(...cellLines(row[col.key]).map(line => line.length)))
  );

const createTableRow = (row: Row, cols: Column[], maxColWidths: Map<string, number>, color: boolean): string => {
  const allCellLines = cols.map(col => cellLines(row[col.key]));
  const maxLines = Math.max(...allCellLines.map(lines => lines.length), 1);
  return Array.from({ length: maxLines }, (_, lineIndex) =>
    cols
      .map((col, colIndex) => {
        const cellWidth = maxColWidths.get(col.key)!;
        const line = allCellLines[colIndex][lineIndex] ?? '';
        const padded = fillColumn(line, cellWidth, COLUMN_FILLER);
        const cell = row[col.key];
        return color && typeof cell === 'object' && isNonEmpty(line)
          ? `\x1b[${cell.ansiStyle}m${line}\x1b[0m${padded.slice(line.length)}`
          : padded;
      })
      .join(COLUMN_SEPARATOR)
  ).join('\n');
};
