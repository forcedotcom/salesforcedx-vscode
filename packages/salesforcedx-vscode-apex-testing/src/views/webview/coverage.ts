/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageEntry, ResultRow, ResultsLabels } from './resultsTypes.js';
import { html, LitElement, nothing } from 'lit';
import { property, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });

const coveragePercentage = ({ percentage, low }: CoverageEntry, labels: ResultsLabels) =>
  percentage === undefined
    ? labels.unavailable
    : html`<span class=${low ? 'low' : 'meets-threshold'}
        >${percent.format(percentage / 100)}<span class="visually-hidden">
          (${low ? labels.low : labels.meetsThreshold})</span
        ></span
      >`;

const coverageList = (entries: readonly CoverageEntry[], testName: string, labels: ResultsLabels) => html`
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
            aria-label=${`${entry.name} · ${testName}`}
          >
            ${entry.name}
          </button>
          ${coveragePercentage(entry, labels)}
        </li>
      `
    )}
  </ul>
`;

class ApexTestCoverageElement extends LitElement {
  @property({ attribute: false })
  public accessor row!: ResultRow;

  @property({ attribute: false })
  public accessor labels!: ResultsLabels;

  @state()
  private accessor expanded = false;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    const { name, coverage, moreCoverage, moreCoverageLabel } = this.row;
    return html`
      ${coverageList(coverage, name, this.labels)}
      ${moreCoverage.length > 0
        ? html`
            <details ?open=${this.expanded} @toggle=${this.onToggle}>
              <summary>${this.expanded ? this.labels.showFewer : moreCoverageLabel}</summary>
              ${this.expanded ? coverageList(moreCoverage, name, this.labels) : nothing}
            </details>
          `
        : nothing}
    `;
  }

  private readonly onToggle = (event: Event): void => {
    if (event.currentTarget instanceof HTMLDetailsElement) this.expanded = event.currentTarget.open;
  };
}

customElements.define('apex-test-coverage', ApexTestCoverageElement);
