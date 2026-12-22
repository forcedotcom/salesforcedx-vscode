/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CoverageEntry, CoverageGaps, ResultsLabels } from './resultsTypes.js';
import { html } from 'lit';

const count = new Intl.NumberFormat();

export const uncoveredLines = (entry: CoverageEntry, gaps: CoverageGaps, rowAction: number, labels: ResultsLabels) => {
  const id = `uncovered-${rowAction}-${entry.action}`;
  return html`
    <button
      type="button"
      class="gap-toggle"
      popovertarget=${id}
      data-show-coverage-gaps=${entry.action}
      aria-label=${gaps.label}
      title=${gaps.label}
    >
      ${count.format(gaps.count)}<span class="gap-caret" aria-hidden="true"></span>
    </button>
    <section class="gap-popover" id=${id} popover="auto" aria-labelledby=${`${id}-title`}>
      <div class="gap-heading">
        <div id=${`${id}-title`}>
          <strong>${labels.uncoveredLines}</strong>
          <div class="gap-component">${entry.name}</div>
        </div>
        <button
          type="button"
          class="gap-copy"
          data-copy-uncovered=${entry.action}
          aria-label=${labels.copyUncovered}
          title=${labels.copyUncovered}
        >
          <span class="copy-icon" aria-hidden="true"></span>
        </button>
      </div>
      <ul class="gap-ranges">
        ${gaps.ranges.map(
          range => html`<li><button type="button" data-action=${range.action}>${range.label}</button></li>`
        )}
      </ul>
    </section>
  `;
};
