/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultRow, ResultsAction, ResultsSnapshot, ThresholdSetting } from './resultsTypes.js';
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

  public showResults(snapshot: ResultsSnapshot): void {
    this.rows = snapshot.rows ?? this.rows;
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
      <main @click=${this.openSource}>${resultsTable(this.rows, strings, this.openThresholdSetting)}</main>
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

  private readonly openSource = (event: MouseEvent): void => {
    const button =
      event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-action]') : null;
    if (!button || !this.snapshot || this.opening || this.selecting) return;
    this.opening = true;
    this.send?.({ type: 'open', renderId: this.snapshot.renderId, action: Number(button.dataset.action) });
  };
}
