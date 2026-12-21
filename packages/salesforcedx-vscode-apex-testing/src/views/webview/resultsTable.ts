/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  ResultSort,
  CoverageMode,
  CoverageGaps,
  ResultRow,
  ResultsLabels,
  ThresholdSetting
} from './resultsTypes.js';
import { html, nothing, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { repeat } from 'lit/directives/repeat.js';
import { ApexTestColumnHelpElement } from './columnHelp.js';
import { ApexTestCoverageElement } from './coverage.js';

customElements.define('apex-test-column-help', ApexTestColumnHelpElement);
customElements.define('apex-test-coverage', ApexTestCoverageElement);

const testOutcome = (row: ResultRow, label: string) => {
  const iconAndLabel = html`<span class="result-icon" aria-hidden="true"></span><span>${label}</span>`;
  const title = ifDefined(row.message ?? undefined);
  return row.failure === undefined
    ? html`<span class="result" data-outcome=${row.outcome} title=${title}>${iconAndLabel}</span>`
    : html`
        <button
          type="button"
          class="result"
          data-outcome=${row.outcome}
          data-action=${row.failure}
          title=${title}
          aria-label=${`${label} · ${row.name}`}
        >
          ${iconAndLabel}
        </button>
      `;
};

type TableControls = {
  sort: ResultSort;
  sortBy: (column: ResultSort['column']) => void;
  mode: (row: ResultRow) => CoverageMode;
  toggle: (row: ResultRow) => void;
  toggleAll: () => void;
  allExpanded: boolean;
  hasCoverage: boolean;
};

const sortHeader = (
  column: ResultSort['column'],
  label: string,
  { sort, sortBy }: TableControls,
  actions?: TemplateResult,
  className?: string
) => {
  const active = sort.column === column;
  return html`<th
    class=${ifDefined(className)}
    scope="col"
    aria-sort=${ifDefined(active ? (sort.ascending ? 'ascending' : 'descending') : undefined)}
  >
    <button type="button" class="sort" @click=${() => sortBy(column)}>
      ${label}
      <span aria-hidden="true">${active ? (sort.ascending ? '↑' : '↓') : '↕'}</span>
    </button>
    ${actions}
  </th>`;
};

const coverageToggle = ({ allExpanded, toggleAll }: TableControls, labels: ResultsLabels) => {
  const label = allExpanded ? labels.collapseAll : labels.expandAll;
  return html`<button type="button" class="bulk-coverage" aria-label=${label} title=${label} @click=${toggleAll}>
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linejoin="round"
    >
      <path d=${allExpanded ? 'M4 3l4 3 4-3M4 13l4-3 4 3' : 'M4 6l4-4 4 4M4 10l4 4 4-4'} />
    </svg>
  </button>`;
};

const testRow = (
  row: ResultRow,
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  controls: TableControls
) => html`
  <tr>
    <th scope="row">
      <button type="button" class="test-source" data-action=${row.action}>${row.name}</button>
    </th>
    <td>${testOutcome(row, row.outcome === 'Pending' ? labels.pending : labels.outcomes[row.outcome])}</td>
    ${row.coverage.length > 0
      ? html`<td>
          <apex-test-coverage
            .mode=${controls.mode(row)}
            .toggleCoverage=${() => controls.toggle(row)}
            .row=${row}
            .gaps=${gaps}
            .labels=${labels}
          ></apex-test-coverage>
        </td>`
      : html`<td class="missing">${labels.unavailable}</td>`}
    <td class="runtime" ?data-slow=${row.isSlow}>${row.runtime}</td>
  </tr>
`;

export const resultsTable = (
  rows: readonly ResultRow[],
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  controls: TableControls,
  openThresholdSetting: (setting: ThresholdSetting) => void
) =>
  rows.length === 0
    ? html`<p>${labels.empty}</p>`
    : html`
        <table>
          <thead>
            <tr>
              ${sortHeader('name', labels.test, controls)} ${sortHeader('outcome', labels.outcome, controls)}
              ${sortHeader(
                'coverage',
                labels.coverage,
                controls,
                html`<apex-test-column-help
                    .label=${labels.coverageHelp}
                    .tooltipId=${'coverage-help-text'}
                    .editLabel=${labels.editCoverageThreshold}
                    .edit=${() => openThresholdSetting('coverage')}
                    .content=${html`
                      <span class="low">${labels.warningCoverage}</span>
                      <span class="meets-threshold">${labels.goodCoverage}</span>
                      <span>${labels.coverageExplanation}</span>
                    `}
                  ></apex-test-column-help>
                  ${controls.hasCoverage ? coverageToggle(controls, labels) : nothing} `
              )}
              ${sortHeader(
                'runtime',
                labels.runtime,
                controls,
                html`<apex-test-column-help
                  .label=${labels.runtimeHelp}
                  .tooltipId=${'runtime-help-text'}
                  .editLabel=${labels.editRuntimeThreshold}
                  .edit=${() => openThresholdSetting('runtime')}
                  .content=${labels.runtimeThreshold}
                ></apex-test-column-help> `,
                'runtime'
              )}
            </tr>
          </thead>
          <tbody>
            ${repeat(
              rows,
              row => row.name,
              row => testRow(row, gaps, labels, controls)
            )}
          </tbody>
        </table>
      `;
