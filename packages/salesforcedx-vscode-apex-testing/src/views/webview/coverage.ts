/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageMode, CoverageEntry, CoverageGaps, ResultRow, ResultsLabels } from './resultsTypes.js';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { uncoveredLines } from './coverageGaps.js';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });

const coveragePercentage = ({ percentage, low }: CoverageEntry, labels: ResultsLabels) =>
  isUndefined(percentage)
    ? labels.unavailable
    : html`<span class=${low ? 'low' : 'meets-threshold'}
        >${percent.format(percentage / 100)}<span class="visually-hidden">
          (${low ? labels.low : labels.meetsThreshold})</span
        ></span
      >`;

const coverageList = (
  entries: readonly CoverageEntry[],
  row: ResultRow,
  gaps: Readonly<Record<number, CoverageGaps>>,
  labels: ResultsLabels
) => html`
  <ul>
    ${repeat(
      entries,
      entry => entry.action,
      entry => html`
        <li>
          <button
            type="button"
            class="coverage-source"
            data-action=${entry.action}
            aria-label=${`${entry.name} · ${row.name}`}
          >
            ${entry.name}
          </button>
          <div class="coverage-data">
            ${coveragePercentage(entry, labels)}
            ${gaps[entry.action] && isNotUndefined(row.action)
              ? uncoveredLines(entry, gaps[entry.action], row.action, labels)
              : nothing}
          </div>
        </li>
      `
    )}
  </ul>
`;

export class ApexTestCoverageElement extends LitElement {
  @property({ attribute: false })
  public accessor row!: ResultRow;

  @property({ attribute: false })
  public accessor labels!: ResultsLabels;

  @property({ attribute: false })
  public accessor gaps!: Readonly<Record<number, CoverageGaps>>;

  @property({ attribute: false })
  public accessor mode!: CoverageMode;

  @property({ attribute: false })
  public accessor toggleCoverage!: () => void;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    const { coverage, coverageSummary } = this.row;
    const expanded = this.mode === 'expanded';
    const label = expanded ? this.labels.collapse : coverageSummary;
    return html`
      <button
        class="coverage-toggle"
        type="button"
        aria-label=${`${label} · ${this.row.name}`}
        title=${label}
        aria-expanded=${expanded}
        @click=${this.toggleCoverage}
      >
        <span aria-hidden="true" class="row-chevron"></span>${expanded ? nothing : label}
      </button>
      ${expanded ? coverageList(coverage, this.row, this.gaps, this.labels) : nothing}
    `;
  }
}
