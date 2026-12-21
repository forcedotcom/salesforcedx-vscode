/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  ComponentCoverageRow,
  CoverageMode,
  ResultSort,
  CoverageGaps,
  ReportCopyResult,
  ResultRow,
  ResultsAction,
  ResultsSnapshot,
  ThresholdSetting
} from './resultsTypes.js';
import { html, LitElement, nothing, type PropertyValues } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { componentsTable, type ComponentSort } from './componentsTable.js';
import { recentRuns } from './recentRuns.js';
import { compactRunThreshold, visibleRows } from './resultsDisplay.js';
import { resultsTable } from './resultsTable.js';

export type ResultsViewState = {
  readonly orgId?: string;
  readonly runKey: string;
  readonly filterText: string;
  readonly failedOnly: boolean;
  readonly sort: ResultSort;
  readonly modes: Readonly<Record<string, CoverageMode>>;
};

const defaultSort: ResultSort = { column: 'outcome', ascending: true };
const defaultComponentSort: ComponentSort = { column: 'coverage', ascending: true };
const componentRenderBatchSize = 200;
const displayedRunKey = (snapshot?: ResultsSnapshot) => snapshot?.selectedRun ?? snapshot?.runs[0]?.key;

@customElement('apex-test-results')
export class ApexTestResultsElement extends LitElement {
  public send?: (action: ResultsAction) => void;
  public restoredState?: ResultsViewState;
  public saveState?: (state: ResultsViewState) => void;

  @state()
  private accessor snapshot: ResultsSnapshot | undefined;

  @state()
  private accessor opening = false;

  @state()
  private accessor selecting = false;

  @state()
  private accessor reportCopied: boolean | undefined;

  @state()
  private accessor copyTooltipDismissed = false;

  @state()
  private accessor filterText = '';

  @state()
  private accessor failedOnly = false;

  @state()
  private accessor sort = defaultSort;

  @state()
  private accessor modes: Readonly<Record<string, CoverageMode>> = {};

  @state()
  private accessor tab: 'tests' | 'components' = 'tests';

  @state()
  private accessor componentFilterText = '';

  @state()
  private accessor belowThresholdOnly = false;

  @state()
  private accessor failedComponentTestsOnly = false;

  @state()
  private accessor componentSort = defaultComponentSort;

  @state()
  private accessor expandedComponents = new Set<number>();

  @state()
  private accessor componentRenderLimit = componentRenderBatchSize;

  private copyFeedbackTimer?: number;
  private rows: readonly ResultRow[] = [];
  private gaps: Readonly<Record<number, CoverageGaps>> = {};
  private components: readonly ComponentCoverageRow[] | undefined;
  private componentRequestPending = false;

  public showResults(snapshot: ResultsSnapshot): void {
    if (snapshot.renderId !== this.snapshot?.renderId) {
      this.querySelector<HTMLElement>(':popover-open')?.hidePopover();
      this.clearCopyFeedback();
    }
    const runKey = displayedRunKey(snapshot);
    if (snapshot.orgId !== this.snapshot?.orgId || runKey !== displayedRunKey(this.snapshot)) {
      const restored = this.restoredState;
      const matching = restored?.runKey === runKey && restored?.orgId === snapshot.orgId ? restored : undefined;
      this.filterText = matching?.filterText ?? '';
      this.failedOnly = matching?.failedOnly ?? false;
      this.sort = matching?.sort ?? defaultSort;
      this.modes = matching?.modes ?? {};
      this.componentFilterText = '';
      this.belowThresholdOnly = false;
      this.failedComponentTestsOnly = false;
      this.componentSort = defaultComponentSort;
      this.expandedComponents = new Set();
      this.components = undefined;
      this.componentRequestPending = false;
      if (matching) this.restoredState = undefined;
    }
    this.rows = snapshot.rows ?? this.rows;
    this.gaps = snapshot.coverageGaps ?? this.gaps;
    if (snapshot.components !== undefined) {
      this.components = snapshot.components;
      this.componentRequestPending = false;
      this.componentRenderLimit = componentRenderBatchSize;
    }
    if (snapshot.hasComponents && snapshot.components === undefined && this.components?.length === 0) {
      this.components = undefined;
    }
    if (!snapshot.hasComponents && this.components?.length === 0 && this.tab === 'components') this.tab = 'tests';
    this.snapshot = snapshot;
    this.opening = snapshot.opening;
    this.selecting = false;
    this.requestComponents();
  }

  protected override updated(changed: PropertyValues): void {
    const runKey = displayedRunKey(this.snapshot);
    if (runKey && ['filterText', 'failedOnly', 'sort', 'modes'].some(key => changed.has(key))) {
      this.saveState?.({
        orgId: this.snapshot?.orgId,
        runKey,
        filterText: this.filterText,
        failedOnly: this.failedOnly,
        sort: this.sort,
        modes: this.modes
      });
    }
    const componentCount = this.components?.length ?? 0;
    if (this.tab === 'components' && this.componentRenderLimit < componentCount) {
      window.requestAnimationFrame(() => {
        this.componentRenderLimit = Math.min(this.componentRenderLimit + componentRenderBatchSize, componentCount);
      });
    }
    if (
      ['snapshot', 'componentFilterText', 'belowThresholdOnly', 'failedComponentTestsOnly'].some(key =>
        changed.has(key)
      )
    ) {
      this.send?.({ type: 'filterTreemap', actions: this.visibleComponents().map(component => component.action) });
    }
  }

  public settleSource(): void {
    this.opening = false;
  }

  public settleReportCopy({ renderId, copied }: ReportCopyResult): void {
    if (this.selecting || renderId !== this.snapshot?.renderId) return;
    window.clearTimeout(this.copyFeedbackTimer);
    this.reportCopied = copied;
    this.copyFeedbackTimer = window.setTimeout(this.clearCopyFeedback, copied ? 2500 : 5000);
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.clearCopyFeedback();
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  private readonly mode = (row: ResultRow): CoverageMode =>
    this.modes[row.name] ?? (this.rows.length > compactRunThreshold ? 'collapsed' : 'expanded');

  private readonly toggle = (row: ResultRow): void => {
    const mode = this.mode(row) === 'expanded' ? 'collapsed' : 'expanded';
    this.modes = { ...this.modes, [row.name]: mode };
  };

  private readonly sortBy = (column: ResultSort['column']): void => {
    this.sort = { column, ascending: this.sort.column === column ? !this.sort.ascending : column !== 'coverage' };
  };

  private readonly sortComponentsBy = (column: ComponentSort['column']): void => {
    this.componentSort = {
      column,
      ascending: this.componentSort.column !== column || !this.componentSort.ascending
    };
  };

  private readonly toggleComponent = (action: number): void => {
    const expanded = new Set(this.expandedComponents);
    if (expanded.has(action)) expanded.delete(action);
    else expanded.add(action);
    this.expandedComponents = expanded;
  };

  protected override render() {
    if (!this.snapshot) return nothing;
    const { runs, selectedRun, hasReport, strings, activeRun, live } = this.snapshot;
    const components = this.components ?? [];
    const hasComponents = this.snapshot.hasComponents ?? components.length > 0;
    const rows = visibleRows(this.rows, this.filterText, this.failedOnly, this.sort);
    const componentQuery = this.componentFilterText.trim().toLocaleLowerCase();
    const componentRows = this.visibleComponents();
    const displayedComponentRows = componentRows.slice(0, this.componentRenderLimit);
    const covered = rows.filter(row => row.coverage.length);
    const allExpanded = covered.every(row => this.mode(row) === 'expanded');
    const toggleAll = () => {
      const mode: CoverageMode = allExpanded ? 'collapsed' : 'expanded';
      this.modes = { ...this.modes, ...Object.fromEntries(covered.map(row => [row.name, mode])) };
    };
    return html`
      <div class="results-toolbar" ?hidden=${runs.length === 0}>
        ${recentRuns(runs, selectedRun, strings, this.selectRun)}
        <div class="report-actions" ?hidden=${!hasReport}>
          <span class="report-copy-status" role="status" ?data-error=${this.reportCopied === false}
            >${this.reportCopied === undefined
              ? nothing
              : this.reportCopied
                ? strings.reportCopied
                : strings.reportCopyFailed}</span
          >
          <button id="view-report" type="button" ?disabled=${this.selecting} @click=${this.viewReport}>
            ${strings.viewReport}
          </button>
          <span class="report-copy-control" @pointerenter=${this.showCopyTooltip} @focusin=${this.showCopyTooltip}>
            <button
              class="report-copy"
              type="button"
              aria-label=${strings.copyReport}
              ?disabled=${this.selecting}
              @keydown=${this.onCopyKeyDown}
              @click=${this.copyReport}
            >
              <span class="copy-icon" aria-hidden="true"></span>
            </button>
            <span class="column-tooltip" role="tooltip" ?hidden=${this.copyTooltipDismissed}
              >${strings.copyReport}</span
            >
          </span>
        </div>
        <div class="result-filters" ?hidden=${this.tab === 'tests' ? this.rows.length === 0 : components.length === 0}>
          <span
            role="status"
            ?hidden=${this.tab === 'tests'
              ? !this.failedOnly && !this.filterText.trim()
              : !this.belowThresholdOnly && !this.failedComponentTestsOnly && !componentQuery}
            >${this.tab === 'tests'
              ? `${rows.length} / ${this.rows.length}`
              : `${componentRows.length} / ${components.length}`}</span
          >
          <input
            type="search"
            placeholder=${this.tab === 'tests' ? strings.filterPlaceholder : strings.filterComponents}
            aria-label=${this.tab === 'tests' ? strings.filter : strings.filterComponents}
            .value=${this.tab === 'tests' ? this.filterText : this.componentFilterText}
            @input=${(event: Event) => {
              if (!(event.target instanceof HTMLInputElement)) return;
              if (this.tab === 'tests') this.filterText = event.target.value;
              else this.componentFilterText = event.target.value;
            }}
          />
          <apex-test-column-help
            .label=${strings.filterHelp}
            .tooltipId=${'filter-help-text'}
            .content=${strings.filter}
          ></apex-test-column-help>
          ${this.tab === 'components'
            ? html`<button
                type="button"
                class="open-treemap"
                aria-label=${strings.openCoverageTreemap}
                title=${strings.openCoverageTreemap}
                @click=${() =>
                  this.send?.({ type: 'openTreemap', actions: componentRows.map(component => component.action) })}
              >
                <span class="treemap-icon" aria-hidden="true"></span>
              </button>`
            : nothing}
          ${this.tab === 'components'
            ? html`<label
                ><input
                  type="checkbox"
                  .checked=${this.failedComponentTestsOnly}
                  @change=${() => {
                    this.failedComponentTestsOnly = !this.failedComponentTestsOnly;
                  }}
                />${strings.failedTestsOnly}</label
              >`
            : nothing}
          <label
            ><input
              type="checkbox"
              .checked=${this.tab === 'tests' ? this.failedOnly : this.belowThresholdOnly}
              @change=${() => {
                if (this.tab === 'tests') this.failedOnly = !this.failedOnly;
                else this.belowThresholdOnly = !this.belowThresholdOnly;
              }}
            />${this.tab === 'tests' ? strings.failedOnly : strings.belowThresholdOnly}</label
          >
        </div>
      </div>
      ${live
        ? html`<div class="live-run">
            <span class="live-run-status" role="status">
              ${live.monitoring ? html`<span class="live-run-spinner" aria-hidden="true"></span>` : nothing}
              ${live.label}${live.error ? ` · ${live.error}` : nothing}
            </span>
            ${live.showProgress
              ? html`<span class="live-run-progress">
                  <progress
                    aria-label=${live.progressLabel ?? live.label}
                    max=${live.total ?? 1}
                    value=${live.completed ?? nothing}
                  ></progress>
                  ${live.progressLabel ?? nothing}
                </span>`
              : nothing}
            ${live.counts ? html`<span class="live-run-counts">${live.counts}</span>` : nothing}
          </div>`
        : nothing}
      ${activeRun && activeRun.key !== displayedRunKey(this.snapshot)
        ? html`<button
            class="live-run-link"
            type="button"
            @click=${() => this.selectRun(activeRun.key === runs[0]?.key ? '' : activeRun.key)}
          >
            <span class="live-run-spinner" aria-hidden="true"></span>
            ${strings.viewCurrentRun} · ${activeRun.label}
          </button>`
        : nothing}
      <div
        class="results-tabs"
        role="tablist"
        aria-label=${strings.coverage}
        ?hidden=${runs.length === 0 || !hasComponents}
      >
        <button type="button" role="tab" aria-selected=${this.tab === 'tests'} @click=${() => (this.tab = 'tests')}>
          ${strings.tests}
        </button>
        <button type="button" role="tab" aria-selected=${this.tab === 'components'} @click=${this.showComponents}>
          ${strings.components}
        </button>
      </div>
      <main
        @click=${this.onTableAction}
        ?aria-busy=${this.tab === 'components' && displayedComponentRows.length < componentRows.length}
      >
        ${this.tab === 'tests'
          ? rows.length === 0 && this.rows.length > 0
            ? html`<p>${strings.noMatches}</p>`
            : live && this.rows.length === 0
              ? nothing
              : resultsTable(
                  rows,
                  this.gaps,
                  strings,
                  {
                    sort: this.sort,
                    sortBy: this.sortBy,
                    mode: this.mode,
                    toggle: this.toggle,
                    toggleAll,
                    allExpanded,
                    hasCoverage: covered.length > 0
                  },
                  this.openThresholdSetting
                )
          : this.components === undefined
            ? nothing
            : componentRows.length === 0
              ? html`<p>${components.length === 0 ? strings.empty : strings.noMatchingComponents}</p>`
              : componentsTable(displayedComponentRows, this.gaps, strings, {
                  sort: this.componentSort,
                  sortBy: this.sortComponentsBy,
                  expanded: this.expandedComponents,
                  toggle: this.toggleComponent
                })}
      </main>
      <p id="status" role="status">${this.opening ? strings.opening : nothing}</p>
    `;
  }

  private readonly selectRun = (runKey: string): void => {
    if (!this.snapshot?.orgId) return;
    this.clearCopyFeedback();
    this.selecting = true;
    this.send?.({ type: 'selectRun', orgId: this.snapshot.orgId, runKey });
  };

  private readonly showComponents = (): void => {
    this.tab = 'components';
    this.componentRenderLimit = componentRenderBatchSize;
    this.requestComponents();
  };

  private readonly requestComponents = (): void => {
    if (
      this.tab !== 'components' ||
      !this.snapshot?.hasComponents ||
      this.components !== undefined ||
      this.componentRequestPending
    )
      return;
    this.componentRequestPending = true;
    this.send?.({ type: 'requestComponents' });
  };

  private readonly visibleComponents = (): readonly ComponentCoverageRow[] => {
    const componentQuery = this.componentFilterText.trim().toLocaleLowerCase();
    return (this.components ?? [])
      .filter(
        row =>
          (!this.belowThresholdOnly || row.low) &&
          (!this.failedComponentTestsOnly ||
            row.tests?.some(test => test.outcome === 'Fail' || test.outcome === 'CompileFail')) &&
          (!componentQuery || row.name.toLocaleLowerCase().includes(componentQuery))
      )
      .toSorted((left, right) => {
        const direction = this.componentSort.ascending ? 1 : -1;
        if (this.componentSort.column === 'name') return left.name.localeCompare(right.name) * direction;
        if (this.componentSort.column === 'coverage') return (left.percentage - right.percentage) * direction;
        const uncovered =
          (left.gapAction === undefined ? 0 : (this.gaps[left.gapAction]?.count ?? 0)) -
          (right.gapAction === undefined ? 0 : (this.gaps[right.gapAction]?.count ?? 0));
        if (this.componentSort.column === 'uncovered') return uncovered * direction;
        return ((left.tests?.length ?? 0) - (right.tests?.length ?? 0)) * direction;
      });
  };

  private readonly viewReport = (): void => {
    if (!this.snapshot?.hasReport || this.selecting) return;
    this.send?.({ type: 'viewReport', renderId: this.snapshot.renderId });
  };

  private readonly copyReport = (): void => {
    if (!this.snapshot?.hasReport || this.selecting) return;
    this.copyTooltipDismissed = true;
    this.clearCopyFeedback();
    this.send?.({ type: 'copyReport', renderId: this.snapshot.renderId });
  };

  private readonly clearCopyFeedback = (): void => {
    window.clearTimeout(this.copyFeedbackTimer);
    this.reportCopied = undefined;
  };

  private readonly showCopyTooltip = (): void => {
    this.copyTooltipDismissed = false;
  };

  private readonly onCopyKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || this.copyTooltipDismissed) return;
    event.stopPropagation();
    this.copyTooltipDismissed = true;
  };

  private readonly openThresholdSetting = (setting: ThresholdSetting): void => {
    this.send?.({ type: 'openThresholdSetting', setting });
  };

  private readonly onTableAction = (event: MouseEvent): void => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>(
            'button[data-action], button[data-copy-uncovered], button[data-show-coverage-gaps]'
          )
        : null;
    if (!button || !this.snapshot || this.selecting) return;
    const { renderId } = this.snapshot;
    const { action, copyUncovered, showCoverageGaps } = button.dataset;
    if (showCoverageGaps !== undefined) {
      if (button.popoverTargetElement?.matches(':popover-open') === false) {
        this.send?.({ type: 'showCoverageGaps', renderId, action: Number(showCoverageGaps) });
      }
      return;
    }
    if (copyUncovered !== undefined) {
      this.send?.({ type: 'copyUncovered', renderId, action: Number(copyUncovered) });
      return;
    }
    if (this.opening) return;
    button.closest<HTMLElement>('[popover]')?.hidePopover();
    this.opening = true;
    this.send?.({ type: 'open', renderId, action: Number(action) });
  };
}
