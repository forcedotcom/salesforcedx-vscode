/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageGaps, ResultRow, ResultsLabels, ThresholdSetting } from './resultsTypes.js';
import { html } from 'lit';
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

const testRow = (row: ResultRow, gaps: Readonly<Record<number, CoverageGaps>>, labels: ResultsLabels) => html`
  <tr>
    <th scope="row"><button type="button" class="test-source" data-action=${row.action}>${row.name}</button></th>
    <td>${testOutcome(row, labels.outcomes[row.outcome])}</td>
    ${row.coverage.length > 0
      ? html`<td><apex-test-coverage .row=${row} .gaps=${gaps} .labels=${labels}></apex-test-coverage></td>`
      : html`<td class="missing">${labels.unavailable}</td>`}
    <td class="runtime" ?data-slow=${row.isSlow}>${row.runtime}</td>
  </tr>
`;

export const resultsTable = (
  rows: readonly ResultRow[],
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels,
  openThresholdSetting: (setting: ThresholdSetting) => void
) =>
  rows.length === 0
    ? html`<p>${labels.empty}</p>`
    : html`
        <table>
          <thead>
            <tr>
              <th scope="col">${labels.test}</th>
              <th scope="col">${labels.outcome}</th>
              <th scope="col">
                ${labels.coverage}<apex-test-column-help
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
              </th>
              <th scope="col" class="runtime">
                ${labels.runtime}<apex-test-column-help
                  .label=${labels.runtimeHelp}
                  .tooltipId=${'runtime-help-text'}
                  .editLabel=${labels.editRuntimeThreshold}
                  .edit=${() => openThresholdSetting('runtime')}
                  .content=${labels.runtimeThreshold}
                ></apex-test-column-help>
              </th>
            </tr>
          </thead>
          <tbody>
            ${repeat(
              rows,
              row => `${row.action}:${row.name}`,
              row => testRow(row, gaps, labels)
            )}
          </tbody>
        </table>
      `;
