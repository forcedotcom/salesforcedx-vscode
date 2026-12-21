/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ComponentCoverageRow, CoverageGaps, ResultsLabels } from './resultsTypes.js';
import { html, LitElement, nothing, type PropertyValues } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { componentsTable, type ComponentSort } from './componentsTable.js';

const componentRenderBatchSize = 200;
const defaultComponentSort: ComponentSort = { column: 'coverage', ascending: true };

export type OrgAggregateCoverageSnapshot = {
  readonly type: 'coverage';
  readonly components: readonly ComponentCoverageRow[];
  readonly coverageThreshold: number;
  readonly gaps: Readonly<Record<number, CoverageGaps>>;
  readonly strings: ResultsLabels;
};

export type OrgAggregateCoverageStatus =
  | { readonly type: 'loading'; readonly message: string }
  | { readonly type: 'error'; readonly message: string };

export type OrgAggregateCoverageAction =
  | { readonly type: 'ready' }
  | { readonly type: 'open'; readonly action: number }
  | { readonly type: 'copyUncovered'; readonly action: number }
  | { readonly type: 'openTreemap'; readonly actions: readonly number[] }
  | { readonly type: 'filterTreemap'; readonly actions: readonly number[] };

@customElement('apex-org-aggregate-coverage')
export class ApexOrgAggregateCoverageElement extends LitElement {
  public send?: (action: OrgAggregateCoverageAction) => void;

  @state()
  private accessor snapshot: OrgAggregateCoverageSnapshot | undefined;

  @state()
  private accessor status: OrgAggregateCoverageStatus | undefined;

  @state()
  private accessor filterText = '';

  @state()
  private accessor belowThresholdOnly = false;

  @state()
  private accessor sort: ComponentSort = defaultComponentSort;

  @state()
  private accessor renderLimit = componentRenderBatchSize;

  @state()
  private accessor opening = false;

  public showCoverage(snapshot: OrgAggregateCoverageSnapshot): void {
    this.snapshot = snapshot;
    this.status = undefined;
    this.filterText = '';
    this.belowThresholdOnly = false;
    this.sort = defaultComponentSort;
    this.renderLimit = componentRenderBatchSize;
    this.opening = false;
  }

  public showStatus(status: OrgAggregateCoverageStatus): void {
    this.status = status;
  }

  public settleSource(): void {
    this.opening = false;
  }

  protected override updated(changed: PropertyValues): void {
    const components = this.visibleComponents();
    if (this.renderLimit < components.length) {
      window.requestAnimationFrame(() => {
        this.renderLimit = Math.min(this.renderLimit + componentRenderBatchSize, components.length);
      });
    }
    if (['snapshot', 'filterText', 'belowThresholdOnly'].some(key => changed.has(key))) {
      this.send?.({ type: 'filterTreemap', actions: components.map(component => component.action) });
    }
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    if (this.status) {
      return html`<main>
        <p class="live-run-status" role="status" ?data-error=${this.status.type === 'error'}>
          ${this.status.type === 'loading' ? html`<span class="live-run-spinner" aria-hidden="true"></span>` : nothing}
          ${this.status.message}
        </p>
      </main>`;
    }
    if (!this.snapshot) return nothing;
    const { components, gaps, strings } = this.snapshot;
    const visible = this.visibleComponents();
    const displayed = visible.slice(0, this.renderLimit);
    const query = this.filterText.trim();
    return html`
      <div class="results-toolbar">
        <div class="result-filters">
          <span role="status" ?hidden=${!query && !this.belowThresholdOnly}
            >${visible.length} / ${components.length}</span
          >
          <input
            type="search"
            placeholder=${strings.filterComponents}
            aria-label=${strings.filterComponents}
            .value=${this.filterText}
            @input=${(event: Event) => {
              if (event.target instanceof HTMLInputElement) this.filterText = event.target.value;
            }}
          />
          <apex-test-column-help
            .label=${strings.filterHelp}
            .tooltipId=${'aggregate-coverage-filter-help-text'}
            .content=${strings.filterComponents}
          ></apex-test-column-help>
          <button
            type="button"
            class="open-treemap"
            aria-label=${strings.openCoverageTreemap}
            title=${strings.openCoverageTreemap}
            @click=${() => this.send?.({ type: 'openTreemap', actions: visible.map(component => component.action) })}
          >
            <span class="treemap-icon" aria-hidden="true"></span>
          </button>
          <label
            ><input
              type="checkbox"
              .checked=${this.belowThresholdOnly}
              @change=${() => {
                this.belowThresholdOnly = !this.belowThresholdOnly;
              }}
            />${strings.belowThresholdOnly}</label
          >
        </div>
      </div>
      <main @click=${this.openSource} ?aria-busy=${displayed.length < visible.length}>
        ${visible.length === 0
          ? html`<p>${components.length === 0 ? strings.empty : strings.noMatchingComponents}</p>`
          : componentsTable(displayed, gaps, strings, {
              sort: this.sort,
              sortBy: this.sortBy,
              expanded: new Set(),
              toggle: () => undefined,
              showTests: false
            })}
      </main>
      <p id="status" role="status">${this.opening ? strings.opening : nothing}</p>
    `;
  }

  private readonly sortBy = (column: ComponentSort['column']): void => {
    this.sort = { column, ascending: this.sort.column !== column || !this.sort.ascending };
  };

  private readonly visibleComponents = (): readonly ComponentCoverageRow[] => {
    const query = this.filterText.trim().toLocaleLowerCase();
    return (this.snapshot?.components ?? [])
      .filter(row => (!this.belowThresholdOnly || row.low) && (!query || row.name.toLocaleLowerCase().includes(query)))
      .toSorted((left, right) => {
        const direction = this.sort.ascending ? 1 : -1;
        if (this.sort.column === 'name') return left.name.localeCompare(right.name) * direction;
        if (this.sort.column === 'coverage') return (left.percentage - right.percentage) * direction;
        if (this.sort.column === 'uncovered') return (left.uncoveredLines - right.uncoveredLines) * direction;
        return 0;
      });
  };

  private readonly openSource = (event: MouseEvent): void => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('button[data-action], button[data-copy-uncovered]')
        : undefined;
    const action = button?.dataset.action;
    const copyUncovered = button?.dataset.copyUncovered;
    if (copyUncovered !== undefined) {
      this.send?.({ type: 'copyUncovered', action: Number(copyUncovered) });
      return;
    }
    if (action === undefined || this.opening) return;
    this.opening = true;
    this.send?.({ type: 'open', action: Number(action) });
  };
}
