/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { property, state } from 'lit/decorators.js';

export class ApexTestColumnHelpElement extends LitElement {
  @property({ attribute: false })
  public accessor label!: string;

  @property({ attribute: false })
  public accessor tooltipId!: string;

  @property({ attribute: false })
  public accessor content!: string | TemplateResult;

  @property({ attribute: false })
  public accessor editLabel: string | undefined;

  @property({ attribute: false })
  public accessor edit: (() => void) | undefined;

  @state()
  private accessor dismissed = false;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    return html`
      <span class="column-help" @pointerenter=${this.show} @focusin=${this.show} @keydown=${this.onKeyDown}>
        <button
          type="button"
          class="column-help-icon"
          aria-label=${this.label}
          aria-describedby=${this.tooltipId}
          @click=${this.onClick}
        ></button>
        <span class="column-tooltip" ?hidden=${this.dismissed}>
          <span class="threshold-description" id=${this.tooltipId} role="tooltip">${this.content}</span>
          ${this.edit
            ? html`<button
                type="button"
                class="column-help-edit"
                aria-label=${this.editLabel}
                title=${this.editLabel}
                @click=${this.edit}
              ></button>`
            : nothing}
        </span>
      </span>
    `;
  }

  private readonly show = (): void => {
    this.dismissed = false;
  };

  private readonly onClick = (event: MouseEvent): void => {
    this.show();
    if (event.currentTarget instanceof HTMLButtonElement) event.currentTarget.focus();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    this.querySelector<HTMLButtonElement>('.column-help-icon')?.focus();
    this.dismissed = true;
  };
}
