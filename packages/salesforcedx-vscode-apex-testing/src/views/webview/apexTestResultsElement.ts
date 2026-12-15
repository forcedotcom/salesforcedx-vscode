/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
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
import { resultsTable } from './resultsTable.js';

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

  private copyFeedbackTimer?: number;
  private rows: readonly ResultRow[] = [];
  private gaps: Readonly<Record<number, CoverageGaps>> = {};

  public showResults(snapshot: ResultsSnapshot): void {
    if (snapshot.renderId !== this.snapshot?.renderId) {
      this.querySelector<HTMLElement>(':popover-open')?.hidePopover();
      this.clearCopyFeedback();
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

  protected override render() {
    if (!this.snapshot) return nothing;
    const { runs, selectedRun, hasReport, strings } = this.snapshot;
    return html`
      <div class="results-toolbar" ?hidden=${runs.length === 0 && !selectedRun}>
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
      </div>
      <main @click=${this.onTableAction}>
        ${resultsTable(this.rows, this.gaps, strings, this.openThresholdSetting)}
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
