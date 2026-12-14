/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageGaps, ResultRow, ResultsAction, ResultsSnapshot, ThresholdSetting } from './resultsTypes.js';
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

  private rows: readonly ResultRow[] = [];
  private gaps: Readonly<Record<number, CoverageGaps>> = {};

  public showResults(snapshot: ResultsSnapshot): void {
    if (snapshot.renderId !== this.snapshot?.renderId) this.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    this.rows = snapshot.rows ?? this.rows;
    this.gaps = snapshot.coverageGaps ?? this.gaps;
    this.snapshot = snapshot;
    this.opening = snapshot.opening;
    this.selecting = false;
  }

  public settleSource(): void {
    this.opening = false;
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
        <button
          id="view-report"
          type="button"
          ?hidden=${!hasReport}
          ?disabled=${this.selecting}
          @click=${this.viewReport}
        >
          ${strings.viewReport}
        </button>
      </div>
      <main @click=${this.onTableAction}>
        ${resultsTable(this.rows, this.gaps, strings, this.openThresholdSetting)}
      </main>
      <p id="status" role="status">${this.opening ? strings.opening : nothing}</p>
    `;
  }

  private readonly selectRun = (runKey: string): void => {
    if (!this.snapshot?.orgId) return;
    this.selecting = true;
    this.send?.({ type: 'selectRun', orgId: this.snapshot.orgId, runKey });
  };

  private readonly viewReport = (): void => {
    if (!this.snapshot?.hasReport || this.selecting) return;
    this.send?.({ type: 'viewReport', renderId: this.snapshot.renderId });
  };

  private readonly openThresholdSetting = (setting: ThresholdSetting): void => {
    this.send?.({ type: 'openThresholdSetting', setting });
  };

  private readonly onTableAction = (event: MouseEvent): void => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('button[data-action], button[data-copy-uncovered]')
        : null;
    if (!button || !this.snapshot || this.selecting) return;
    const { renderId } = this.snapshot;
    const { action, copyUncovered } = button.dataset;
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
