/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { css, html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';

export type SoqlSearchSelectOption = { readonly label: string; readonly value: string };

const normalize = (value: string): string => value.trim().toLocaleLowerCase();

const matches = (option: SoqlSearchSelectOption, filter: string): boolean => {
  const terms = normalize(filter).split(/\s+/u).filter(Boolean);
  return terms.every(term => normalize(option.label).includes(term));
};

const highlightedLabel = (label: string, filter: string) => {
  const match = normalize(filter);
  const index = match ? normalize(label).indexOf(match) : -1;
  return index < 0
    ? label
    : html`${label.slice(0, index)}<mark>${label.slice(index, index + match.length)}</mark>${label.slice(
        index + match.length
      )}`;
};

export class SoqlSearchSelectElement extends LitElement {
  public static override styles = css`
    :host {
      display: block;
      min-width: 0;
      position: relative;
    }
    input {
      background: var(--vscode-settings-dropdownBackground, var(--vscode-input-background));
      border: 1px solid var(--vscode-settings-dropdownBorder, var(--vscode-input-border));
      border-radius: 4px;
      box-sizing: border-box;
      color: var(--vscode-settings-dropdownForeground, var(--vscode-input-foreground));
      font-family: var(--vscode-font-family, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      line-height: 18px;
      min-width: 0;
      padding: 4px 28px 4px 6px;
      width: 100%;
    }
    input:focus {
      border-color: var(--vscode-focusBorder, #007fd4);
      outline: 1px solid var(--vscode-focusBorder, #007fd4);
      outline-offset: -1px;
    }
    input[aria-invalid='true'] {
      background: var(--vscode-inputValidation-errorBackground);
      border-color: var(--vscode-inputValidation-errorBorder);
    }
    .chevron {
      color: var(--vscode-foreground);
      pointer-events: none;
      position: absolute;
      right: 9px;
      top: 5px;
    }
    ul {
      background: var(--vscode-settings-dropdownBackground, var(--vscode-input-background));
      border: 1px solid var(--vscode-settings-dropdownBorder, var(--vscode-input-border));
      box-sizing: border-box;
      list-style: none;
      margin: 2px 0 0;
      max-height: 14rem;
      overflow-y: auto;
      padding: 2px 0;
      position: absolute;
      width: 100%;
      z-index: 2;
    }
    li {
      color: var(--vscode-settings-dropdownForeground, var(--vscode-input-foreground));
      cursor: pointer;
      padding: 3px 6px;
      white-space: nowrap;
    }
    li:hover,
    li[data-active] {
      background: var(--vscode-list-hoverBackground);
      color: var(--vscode-list-hoverForeground);
    }
    li[aria-selected='true'] {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
    }
    mark {
      background: transparent;
      color: var(--vscode-list-highlightForeground, #2aaaff);
      font-weight: 700;
    }
    .empty {
      color: var(--vscode-descriptionForeground);
      cursor: default;
    }
  `;

  @property({ type: Boolean, reflect: true }) public accessor disabled = false;
  @property({ type: Boolean, reflect: true }) public accessor invalid = false;
  @property({ attribute: false }) public accessor options: readonly SoqlSearchSelectOption[] = [];
  @property() public accessor label = '';
  @property() public accessor placeholder = '';
  @property() public accessor value = '';

  @state() private accessor filter = '';
  @state() private accessor isOpen = false;
  @state() private accessor activeIndex = -1;

  protected override updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('value')) this.filter = '';
  }

  /** Opens the searchable option list and gives its input keyboard focus. */
  public async open(): Promise<void> {
    if (this.disabled) return;
    this.openOptions();
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLInputElement>('input')?.focus();
  }

  protected override render() {
    const options = this.options.filter(option => matches(option, this.filter));
    const display = this.isOpen ? this.filter : (this.options.find(option => option.value === this.value)?.label ?? '');
    return html`
      <input
        aria-activedescendant=${this.activeIndex >= 0 ? `option-${this.activeIndex}` : nothing}
        aria-autocomplete="list"
        aria-busy=${this.getAttribute('aria-busy') ?? 'false'}
        aria-controls="options"
        aria-expanded=${String(this.isOpen)}
        aria-haspopup="listbox"
        aria-invalid=${String(this.invalid)}
        aria-label=${this.label}
        autocomplete="off"
        ?disabled=${this.disabled}
        placeholder=${this.placeholder}
        role="combobox"
        .value=${display}
        @blur=${this.close}
        @focus=${this.openOptions}
        @input=${this.filterOptions}
        @keydown=${this.handleKeydown}
      />
      <span class="chevron" aria-hidden="true">⌄</span>
      ${this.isOpen
        ? html`<ul id="options" role="listbox" aria-label=${this.label}>
            ${options.length === 0
              ? html`<li class="empty">No results found.</li>`
              : repeat(
                  options,
                  option => option.value,
                  (option, index) =>
                    html`<li
                      aria-selected=${String(option.value === this.value)}
                      data-active=${index === this.activeIndex ? '' : nothing}
                      id="option-${index}"
                      role="option"
                      @mousedown=${(event: MouseEvent) => event.preventDefault()}
                      @click=${() => this.select(option)}
                    >
                      ${highlightedLabel(option.label, this.filter)}
                    </li>`
                )}
          </ul>`
        : nothing}
    `;
  }

  private readonly openOptions = (): void => {
    if (this.disabled) return;
    this.filter = '';
    this.isOpen = true;
    this.activeIndex = -1;
  };

  private readonly filterOptions = (event: Event): void => {
    if (this.disabled) return;
    if (!(event.currentTarget instanceof HTMLInputElement)) return;
    this.filter = event.currentTarget.value;
    this.isOpen = true;
    this.activeIndex = -1;
  };

  private readonly close = (): void => {
    this.filter = '';
    this.isOpen = false;
    this.activeIndex = -1;
    this.dispatchEvent(new Event('soql-search-select-dismissed', { bubbles: true, composed: true }));
  };

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (this.disabled) return;
    const options = this.options.filter(option => matches(option, this.filter));
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.isOpen = true;
      this.activeIndex = Math.min(this.activeIndex + 1, options.length - 1);
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex = Math.max(this.activeIndex - 1, 0);
    }
    if (event.key === 'Enter' && this.activeIndex >= 0) {
      event.preventDefault();
      this.select(options[this.activeIndex]);
    }
    if (event.key === 'Escape') {
      this.close();
    }
  };

  private readonly select = (option: SoqlSearchSelectOption | undefined): void => {
    if (!option || this.disabled) return;
    this.value = option.value;
    this.filter = '';
    this.isOpen = false;
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-search-select': SoqlSearchSelectElement;
  }
}
