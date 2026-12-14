/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultsLabels, RunSummary } from './resultsTypes.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import { VscodeSingleSelect } from '@vscode-elements/elements/dist/vscode-single-select/index.js';
import { html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

const latestRunValue = 'latest';
const runTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

const runLabel = (run: RunSummary, prefix?: string) =>
  [prefix, run.timestamp === undefined ? undefined : runTime.format(run.timestamp), run.testClass, run.outcome]
    .filter(Boolean)
    .join(' · ');

export const recentRuns = (
  runs: readonly RunSummary[],
  selected: RunSummary | undefined,
  labels: ResultsLabels,
  selectRun: (key: string) => void
) => {
  const [latest, ...older] = runs;
  const selectedIsListed = older.some(run => selected?.key === run.key);
  return html`
    <span aria-hidden="true">${labels.recentRuns}</span>
    <vscode-single-select
      id="recent-runs"
      .label=${labels.recentRuns}
      @change=${(event: Event) => {
        if (event.currentTarget instanceof VscodeSingleSelect) {
          const key = event.currentTarget.value;
          selectRun(key === latestRunValue ? '' : key);
        }
      }}
    >
      ${latest
        ? html`<vscode-option .value=${latestRunValue} ?selected=${!selected}
            >${runLabel(latest, labels.latestRun)}</vscode-option
          >`
        : nothing}
      ${repeat(
        older,
        run => run.key,
        run => html`
          <vscode-option .value=${run.key} ?selected=${selected?.key === run.key}>${runLabel(run)}</vscode-option>
        `
      )}
      ${selected && !selectedIsListed
        ? html`<vscode-option .value=${selected.key} selected disabled>${runLabel(selected)}</vscode-option>`
        : nothing}
    </vscode-single-select>
  `;
};
