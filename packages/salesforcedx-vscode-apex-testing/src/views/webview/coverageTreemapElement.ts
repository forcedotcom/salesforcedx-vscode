/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ComponentCoverageRow, ResultsLabels } from './resultsTypes.js';
import { html, LitElement, nothing, type PropertyValues } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { componentCoverageTreemap } from './componentCoverageTreemap.js';

const treemapRenderBatchSize = 200;

export type CoverageTreemapSnapshot = {
  readonly type: 'treemap';
  readonly components: readonly ComponentCoverageRow[];
  readonly coverageThreshold: number;
  readonly strings: ResultsLabels;
};

export type CoverageTreemapEvent = CoverageTreemapSnapshot | { readonly type: 'clearTreemap' };

@customElement('apex-coverage-treemap')
export class ApexCoverageTreemapElement extends LitElement {
  public send?: (action: number) => void;

  @state()
  private accessor snapshot: CoverageTreemapSnapshot | undefined;

  @state()
  private accessor renderLimit = treemapRenderBatchSize;

  public showTreemap(snapshot: CoverageTreemapSnapshot): void {
    this.snapshot = snapshot;
    this.renderLimit = treemapRenderBatchSize;
  }

  public clearTreemap(): void {
    this.snapshot = undefined;
  }

  protected override updated(_changed: PropertyValues): void {
    if (!this.snapshot || this.renderLimit >= this.snapshot.components.length) return;
    window.requestAnimationFrame(() => {
      this.renderLimit = Math.min(this.renderLimit + treemapRenderBatchSize, this.snapshot?.components.length ?? 0);
    });
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    if (!this.snapshot) return nothing;
    const { components, strings, coverageThreshold } = this.snapshot;
    return html`<main
      @click=${this.openSource}
      @keydown=${this.openSource}
      ?aria-busy=${this.renderLimit < components.length}
    >
      ${componentCoverageTreemap(components.slice(0, this.renderLimit), strings, coverageThreshold)}
    </main>`;
  }

  private readonly openSource = (event: MouseEvent | KeyboardEvent): void => {
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
    const tile = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
    const action = tile?.dataset.action;
    if (action !== undefined) {
      event.preventDefault();
      this.send?.(Number(action));
    }
  };
}
