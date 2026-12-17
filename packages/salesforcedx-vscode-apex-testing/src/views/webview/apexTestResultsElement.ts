/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  CoverageMode,
  ResultSort,
  CoverageGaps,
  ReportCopyResult,
  ResultRow,
  ResultsAction,
  ResultsSnapshot,
  ThresholdSetting
} from './resultsTypes.js';
import { html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { recentRuns } from './recentRuns.js';
import { compactRunThreshold, visibleCoverageCount, visibleRows } from './resultsDisplay.js';
import { resultsTable } from './resultsTable.js';

const defaultSort: ResultSort = { column: 'outcome', ascending: true };
const displayedRunKey = (snapshot?: ResultsSnapshot) => snapshot?.selectedRun ?? snapshot?.runs[0]?.key;

@customElement('apex-test-results')
export class ApexTestResultsElement extends LitElement {
  public send?: (action: ResultsAction) => void;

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
  private accessor modes: Readonly<Record<number, CoverageMode>> = {};

  private copyFeedbackTimer?: number;
  private rows: readonly ResultRow[] = [];
  private gaps: Readonly<Record<number, CoverageGaps>> = {};

  public showResults(snapshot: ResultsSnapshot): void {
    if (snapshot.renderId !== this.snapshot?.renderId) {
      this.querySelector<HTMLElement>(':popover-open')?.hidePopover();
      this.clearCopyFeedback();
    }
    if (snapshot.orgId !== this.snapshot?.orgId || displayedRunKey(snapshot) !== displayedRunKey(this.snapshot)) {
      this.filterText = '';
      this.failedOnly = false;
      this.sort = defaultSort;
      this.modes = {};
    }
    this.rows = snapshot.rows ?? this.rows;
    this.gaps = snapshot.coverageGaps ?? this.gaps;
    this.snapshot = snapshot;
    this.opening = snapshot.opening;
    this.selecting = false;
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
    this.modes[row.action] ?? (this.rows.length > compactRunThreshold ? 'collapsed' : 'preview');

  private readonly toggle = (row: ResultRow): void => {
    const mode = this.mode(row) === 'expanded' ? 'collapsed' : 'expanded';
    this.modes = { ...this.modes, [row.action]: mode };
  };

  private readonly sortBy = (column: ResultSort['column']): void => {
    this.sort = { column, ascending: this.sort.column === column ? !this.sort.ascending : column !== 'coverage' };
  };

  protected override render() {
    if (!this.snapshot) return nothing;
    const { runs, selectedRun, hasReport, strings } = this.snapshot;
    const rows = visibleRows(this.rows, this.filterText, this.failedOnly, this.sort);
    const covered = rows.filter(row => row.coverage.length);
    const allExpanded = covered.every(
      row =>
        this.mode(row) === 'expanded' || (this.mode(row) === 'preview' && row.coverage.length <= visibleCoverageCount)
    );
    const toggleAll = () => {
      const mode: CoverageMode = allExpanded ? 'collapsed' : 'expanded';
      this.modes = { ...this.modes, ...Object.fromEntries(covered.map(row => [row.action, mode])) };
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
        <div class="result-filters" ?hidden=${this.rows.length === 0}>
          <span role="status" ?hidden=${!this.failedOnly && !this.filterText.trim()}
            >${rows.length} / ${this.rows.length}</span
          >
          <input
            type="search"
            placeholder=${strings.filterPlaceholder}
            aria-label=${strings.filter}
            .value=${this.filterText}
            @input=${(event: Event) => {
              if (event.target instanceof HTMLInputElement) this.filterText = event.target.value;
            }}
          />
          <apex-test-column-help
            .label=${strings.filterHelp}
            .tooltipId=${'filter-help-text'}
            .content=${strings.filter}
          ></apex-test-column-help>
          <label
            ><input
              type="checkbox"
              .checked=${this.failedOnly}
              @change=${() => {
                this.failedOnly = !this.failedOnly;
              }}
            />${strings.failedOnly}</label
          >
        </div>
      </div>
      <main @click=${this.onTableAction}>
        ${rows.length === 0 && this.rows.length > 0
          ? html`<p>${strings.noMatches}</p>`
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
            )}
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
