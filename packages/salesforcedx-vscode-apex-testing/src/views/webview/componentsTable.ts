/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ComponentCoverageRow, CoverageGaps, ResultsLabels } from './resultsTypes.js';
import { html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { uncoveredLines } from './coverageGaps.js';

export type ComponentSort = { column: 'name' | 'coverage' | 'uncovered'; ascending: boolean };

type ComponentTableControls = {
  readonly sort: ComponentSort;
  readonly sortBy: (column: ComponentSort['column']) => void;
  readonly expanded: ReadonlySet<number>;
  readonly toggle: (action: number) => void;
};

const sortHeader = (column: ComponentSort['column'], label: string, { sort, sortBy }: ComponentTableControls) => {
  const active = sort.column === column;
  return html`<th scope="col" aria-sort=${active ? (sort.ascending ? 'ascending' : 'descending') : nothing}>
    <button type="button" class="sort" @click=${() => sortBy(column)}>
      ${label}<span aria-hidden="true">${active ? (sort.ascending ? '↑' : '↓') : '↕'}</span>
    </button>
  </th>`;
};

const outcome = (row: ComponentCoverageRow['tests'][number], labels: ResultsLabels) =>
  html`<span class="component-test-outcome" data-outcome=${row.outcome}>${labels.outcomes[row.outcome]}</span>`;

const componentRow = (
  row: ComponentCoverageRow,
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  controls: ComponentTableControls
) => {
  const expanded = controls.expanded.has(row.action);
  const gap = row.gapAction === undefined ? undefined : gaps[row.gapAction];
  return html`
    <tr>
      <th scope="row"><button type="button" class="test-source" data-action=${row.action}>${row.name}</button></th>
      <td>${row.type === 'ApexClass' ? labels.apexClass : labels.apexTrigger}</td>
      <td class=${row.low ? 'low' : 'meets-threshold'}>${row.percentage}%</td>
      <td>
        ${gap && row.gapAction !== undefined
          ? uncoveredLines(
              { name: row.name, percentage: row.percentage, low: row.low, action: row.gapAction },
              gap,
              row.action,
              labels
            )
          : nothing}
      </td>
      <td>
        ${row.tests.length > 0
          ? html`<button
              type="button"
              class="component-tests-toggle"
              aria-expanded=${expanded}
              @click=${() => controls.toggle(row.action)}
            >
              ${row.tests.length} ${labels.tests}
            </button>`
          : nothing}
      </td>
    </tr>
    ${expanded
      ? html`<tr class="component-tests">
          <td colspan="5">
            <ul>
              ${repeat(
                row.tests,
                test => test.name,
                test => html`<li><span>${test.name}</span>${outcome(test, labels)}</li>`
              )}
            </ul>
          </td>
        </tr>`
      : nothing}
  `;
};

export const componentsTable = (
  rows: readonly ComponentCoverageRow[],
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  controls: ComponentTableControls
) => html`
  <p class="coverage-explanation">${labels.componentCoverageExplanation}</p>
  <table class="components-table">
    <thead>
      <tr>
        ${sortHeader('name', labels.components, controls)}
        <th scope="col">${labels.type}</th>
        ${sortHeader('coverage', labels.coverage, controls)} ${sortHeader('uncovered', labels.uncoveredLines, controls)}
        <th scope="col">${labels.tests}</th>
      </tr>
    </thead>
    <tbody>
      ${repeat(
        rows,
        row => row.action,
        row => componentRow(row, gaps, labels, controls)
      )}
    </tbody>
  </table>
`;
