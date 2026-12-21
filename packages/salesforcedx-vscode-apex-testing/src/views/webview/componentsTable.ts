/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ComponentCoverageRow, CoverageGaps, ResultsLabels } from './resultsTypes.js';
import { html, nothing } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { repeat } from 'lit/directives/repeat.js';
import { uncoveredLines } from './coverageGaps.js';

export type ComponentSort = { column: 'name' | 'coverage' | 'uncovered' | 'tests'; ascending: boolean };

type ComponentTableControls = {
  readonly sort: ComponentSort;
  readonly sortBy: (column: ComponentSort['column']) => void;
  readonly expanded: ReadonlySet<number>;
  readonly toggle: (action: number) => void;
  readonly showTests?: boolean;
};

const sortHeader = (column: ComponentSort['column'], label: string, { sort, sortBy }: ComponentTableControls) => {
  const active = sort.column === column;
  return html`<th scope="col" aria-sort=${active ? (sort.ascending ? 'ascending' : 'descending') : nothing}>
    <button type="button" class="sort" @click=${() => sortBy(column)}>
      ${label}<span aria-hidden="true">${active ? (sort.ascending ? '↑' : '↓') : '↕'}</span>
    </button>
  </th>`;
};

type ComponentTest = NonNullable<ComponentCoverageRow['tests']>[number];

const outcome = (row: ComponentTest, labels: ResultsLabels) => html`
  ${row.failure === undefined
    ? html`<span class="result" data-outcome=${row.outcome} title=${ifDefined(row.message ?? undefined)}>
        <span class="result-icon" aria-hidden="true"></span><span>${labels.outcomes[row.outcome]}</span>
      </span>`
    : html`<button
        type="button"
        class="result"
        data-outcome=${row.outcome}
        data-action=${row.failure}
        title=${ifDefined(row.message ?? undefined)}
        aria-label=${`${labels.outcomes[row.outcome]} · ${row.name}`}
      >
        <span class="result-icon" aria-hidden="true"></span><span>${labels.outcomes[row.outcome]}</span>
      </button>`}
`;

const componentRow = (
  row: ComponentCoverageRow,
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  controls: ComponentTableControls
) => {
  const showTests = controls.showTests ?? true;
  const expanded = controls.expanded.has(row.action);
  const gap = row.gapAction === undefined ? undefined : gaps[row.gapAction];
  const tests = row.tests ?? [];
  const failedTests = tests.filter(test => test.outcome === 'Fail' || test.outcome === 'CompileFail').length;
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
      ${showTests
        ? html`<td>
            ${row.tests === undefined
              ? nothing
              : tests.length > 0
                ? html`<button
                    type="button"
                    class="coverage-toggle component-tests-toggle"
                    aria-expanded=${expanded}
                    @click=${() => controls.toggle(row.action)}
                  >
                    <span class="row-chevron" aria-hidden="true"></span>${tests.length}
                    ${labels.tests}${failedTests > 0
                      ? html`<span aria-hidden="true"> · </span>${failedTests} ${labels.outcomes.Fail}`
                      : nothing}
                  </button>`
                : nothing}
          </td>`
        : nothing}
    </tr>
    ${expanded
      ? html`<tr class="component-tests-row">
          <td class="component-tests-spacer" colspan="3" aria-hidden="true"></td>
          <td colspan=${showTests ? '2' : '1'}>
            <table class="component-tests">
              <tbody>
                ${repeat(
                  tests,
                  test => test.action,
                  test =>
                    html`<tr>
                      <td>
                        <button type="button" class="test-source" data-action=${test.action}>${test.name}</button>
                      </td>
                      <td>${outcome(test, labels)}</td>
                    </tr>`
                )}
              </tbody>
            </table>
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
        ${(controls.showTests ?? true) ? sortHeader('tests', labels.tests, controls) : nothing}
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
