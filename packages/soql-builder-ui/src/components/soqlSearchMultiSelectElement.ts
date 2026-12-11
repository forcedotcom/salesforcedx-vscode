/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlSearchSelectOption } from './soqlSearchSelectElement.js';
import { css, html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';

const normalize = (value: string): string => value.trim().toLocaleLowerCase();
const matches = (option: SoqlSearchSelectOption, filter: string): boolean =>
  normalize(filter)
    .split(/\s+/u)
    .filter(Boolean)
    .every(term => [option.label, option.value].some(value => normalize(value).includes(term)));

const highlightedLabel = (label: string, filter: string) => {
  const match = normalize(filter);
  const index = match ? normalize(label).indexOf(match) : -1;
  return index < 0
    ? label
    : html`${label.slice(0, index)}<mark>${label.slice(index, index + match.length)}</mark>${label.slice(
        index + match.length
      )}`;
};

export class SoqlSearchMultiSelectElement extends LitElement {
  public static override shadowRootOptions: ShadowRootInit = { ...LitElement.shadowRootOptions, delegatesFocus: true };
  public static override styles = css`
    :host {
      display: block;
      min-width: 0;
      position: relative;
    }
    .face {
      align-items: center;
      background: var(--vscode-settings-dropdownBackground, var(--vscode-input-background));
      border: 1px solid var(--vscode-settings-dropdownBorder, var(--vscode-input-border));
      border-radius: 4px;
      box-sizing: border-box;
      display: flex;
      width: 100%;
    }
    :host([invalid]) .face {
      background: var(--vscode-inputValidation-errorBackground);
      border-color: var(--vscode-inputValidation-errorBorder);
    }
    .face:focus-within {
      border-color: var(--vscode-focusBorder, #007fd4);
      outline: 1px solid var(--vscode-focusBorder, #007fd4);
      outline-offset: -1px;
    }
    .badge {
      color: var(--vscode-foreground);
      flex: none;
      padding: 4px 6px;
      white-space: nowrap;
    }
    input {
      background: transparent;
      border: 0;
      color: var(--vscode-input-foreground, var(--vscode-foreground));
      font-family: var(--vscode-font-family, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      min-width: 0;
      padding: 4px;
      width: 100%;
    }
    input:focus {
      outline: 0;
    }
    .chevron {
      color: var(--vscode-foreground);
      padding-right: 8px;
      pointer-events: none;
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
    .empty {
      color: var(--vscode-descriptionForeground);
      cursor: default;
    }
    .check {
      accent-color: var(--vscode-checkbox-selectBackground, var(--vscode-focusBorder));
      flex: none;
      height: 16px;
      margin: 0 6px 0 0;
      padding: 0;
      pointer-events: none;
      vertical-align: middle;
      width: 16px;
    }
    mark {
      background: transparent;
      color: var(--vscode-list-highlightForeground, #2aaaff);
      font-weight: 700;
    }
  `;

  @property({ type: Boolean, reflect: true }) public accessor invalid = false;
  @property({ type: Boolean, reflect: true }) public accessor disabled = false;
  @property() public accessor name = '';
  @property({ attribute: false }) public accessor options: readonly SoqlSearchSelectOption[] = [];
  @property() public accessor label = '';
  @property({ attribute: false }) public accessor value: readonly string[] = [];
  @state() private accessor filter = '';
  @state() private accessor isOpen = false;
  @state() private accessor activeIndex = -1;

  protected override render() {
    const options = this.options.filter(option => matches(option, this.filter));
    return html`<div class="face">
        <span class="badge">${this.value.length} Selected</span
        ><input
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
          role="combobox"
          .value=${this.filter}
          @focus=${this.openOptions}
          @input=${this.filterOptions}
          @keydown=${this.handleKeydown}
        /><span class="chevron" aria-hidden="true">⌄</span>
      </div>
      ${this.isOpen
        ? html`<ul id="options" role="listbox" aria-label=${this.label} aria-multiselectable="true">
            ${options.length === 0
              ? html`<li class="empty">No results found.</li>`
              : repeat(
                  options,
                  option => option.value,
                  (option, index) =>
                    html`<li
                      aria-selected=${String(this.value.includes(option.value))}
                      data-active=${index === this.activeIndex ? '' : nothing}
                      id="option-${index}"
                      role="option"
                      @mousedown=${(event: MouseEvent) => event.preventDefault()}
                      @click=${() => this.toggle(option)}
                    >
                      <input
                        class="check"
                        type="checkbox"
                        tabindex="-1"
                        .checked=${this.value.includes(option.value)}
                      />${highlightedLabel(option.label, this.filter)}
                    </li>`
                )}
          </ul>`
        : nothing}`;
  }
  /** Opens the searchable option list and gives its input keyboard focus. */
  public async open(): Promise<void> {
    if (this.disabled) return;
    this.openOptions();
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLInputElement>('input')?.focus();
  }

  private readonly openOptions = (): void => {
    this.filter = '';
    this.isOpen = true;
    this.activeIndex = -1;
  };
  private readonly filterOptions = (event: Event): void => {
    if (event.currentTarget instanceof HTMLInputElement) this.filter = event.currentTarget.value;
    this.isOpen = true;
    this.activeIndex = -1;
  };
  private readonly handleKeydown = (event: KeyboardEvent): void => {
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
      this.toggle(options[this.activeIndex]);
    }
    if (event.key === 'Escape') {
      this.isOpen = false;
      this.filter = '';
      this.dispatchEvent(new Event('soql-search-multi-select-dismissed'));
    }
  };
  private readonly toggle = (option: SoqlSearchSelectOption | undefined): void => {
    if (!option) return;
    this.value = this.value.includes(option.value)
      ? this.value.filter(value => value !== option.value)
      : [...this.value, option.value];
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
}
declare global {
  interface HTMLElementTagNameMap {
    'soql-search-multi-select': SoqlSearchMultiSelectElement;
  }
}
