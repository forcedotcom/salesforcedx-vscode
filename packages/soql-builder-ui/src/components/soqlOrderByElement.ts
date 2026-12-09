/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState } from '../domain.js';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import { VscodeSingleSelect } from '@vscode-elements/elements/dist/vscode-single-select/index.js';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { selectedFirstOptions } from '../optionPresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchSelectElement.js';

export type SoqlOrderByLabels = {
  readonly addOrderBy: string;
  readonly ascending: string;
  readonly descending: string;
  readonly direction: string;
  readonly loading: string;
  readonly noResults: string;
  readonly nulls: string;
  readonly nullsFirst: string;
  readonly nullsLast: string;
  readonly orderBy: string;
  readonly moveDown: string;
  readonly moveUp: string;
  readonly removeSortField: string;
  readonly savedSortFields: string;
};

type Direction = 'ASC' | 'DESC';
type NullOrdering = 'NULLS FIRST' | 'NULLS LAST';

export class SoqlOrderByElement extends LitElement {
  @property({ type: Boolean })
  public accessor isLoading = false;

  @property({ attribute: false })
  public accessor fields: SoqlBuilderState['metadata']['fields'] = [];

  @property({ attribute: false })
  public accessor labels!: SoqlOrderByLabels;

  @property({ attribute: false })
  public accessor orderBy: SoqlBuilderState['query']['orderBy'] = [];

  @state()
  private accessor fieldName = '';

  @state()
  private accessor direction: Direction | undefined;

  @state()
  private accessor nullOrdering: NullOrdering | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    // Keep the form-associated VSCode controls in the builder form's tree.
    return this;
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (!changed.has('orderBy')) return;
    const selected = this.orderBy.find(orderBy => orderBy.field === this.fieldName);
    if (selected) {
      this.selectOrderBy(selected);
      return;
    }
    const first = this.orderBy[0];
    if (first) this.selectOrderBy(first);
    else this.clearSelection();
  }

  protected override render() {
    const sortableFields = this.fields.filter(field => field.sortable);
    const options = selectedFirstOptions(
      this.fieldName ? [this.fieldName] : [],
      sortableFields.map(field => ({ label: field.label, name: field.name }))
    );
    const status = this.isLoading
      ? `${this.labels.loading} ${this.labels.orderBy}`
      : options.length === 0
        ? `${this.labels.noResults} ${this.labels.orderBy}`
        : nothing;

    return html`
      <fieldset class="order-by-editor" ?disabled=${this.isLoading} aria-label=${this.labels.orderBy}>
        <legend>${this.labels.orderBy}</legend>
        <div class="order-by-inputs">
          <label>
            ${this.labels.orderBy}
            <soql-search-select
              name="orderByField"
              label=${this.labels.orderBy}
              aria-busy=${this.isLoading ? 'true' : 'false'}
              ?disabled=${this.isLoading}
              .value=${this.fieldName}
              .options=${options.map(field => ({
                label: field.name === field.label ? field.name : `${field.name} — ${field.label}`,
                value: field.name
              }))}
              @change=${this.changeField}
            ></soql-search-select>
          </label>
          <label>
            ${this.labels.direction}
            <vscode-single-select
              name="orderByDirection"
              .value=${this.direction ?? ''}
              ?disabled=${this.isLoading}
              @change=${this.changeDirection}
            >
              <vscode-option value="">${this.labels.direction}</vscode-option>
              <vscode-option value="ASC">${this.labels.ascending}</vscode-option>
              <vscode-option value="DESC">${this.labels.descending}</vscode-option>
            </vscode-single-select>
          </label>
          <label>
            ${this.labels.nulls}
            <vscode-single-select
              name="orderByNulls"
              .value=${this.nullOrdering ?? ''}
              ?disabled=${this.isLoading}
              @change=${this.changeNullOrdering}
            >
              <vscode-option value="">${this.labels.nulls}</vscode-option>
              <vscode-option value="NULLS FIRST">${this.labels.nullsFirst}</vscode-option>
              <vscode-option value="NULLS LAST">${this.labels.nullsLast}</vscode-option>
            </vscode-single-select>
          </label>
          <vscode-button
            type="button"
            ?disabled=${this.isLoading || this.fieldName.length === 0}
            @click=${this.addOrUpdate}
            >${this.labels.addOrderBy}</vscode-button
          >
          ${this.orderBy.some(orderBy => orderBy.field === this.fieldName)
            ? html`<vscode-button type="button" secondary @click=${this.removeSelectedOrderBy}
                >${this.labels.removeSortField}</vscode-button
              >`
            : nothing}
        </div>
        ${status === nothing ? nothing : html`<span class="status" role="status" aria-live="polite">${status}</span>`}
        ${this.orderBy.length > 1
          ? html`<ol class="order-by-list" aria-label=${this.labels.savedSortFields}>
              ${this.orderBy.map((orderBy, index) => {
                const isSelected = orderBy.field === this.fieldName;
                return html`<li ?data-selected=${isSelected}>
                  <vscode-button type="button" secondary @click=${() => this.selectOrderBy(orderBy)}
                    >${[orderBy.field, orderBy.order, orderBy.nulls].filter(Boolean).join(' ')}</vscode-button
                  >
                  <vscode-button
                    type="button"
                    secondary
                    ?disabled=${index === 0}
                    @click=${() => this.moveOrderBy(orderBy.field, 'up')}
                    >${this.labels.moveUp} ${orderBy.field}</vscode-button
                  >
                  <vscode-button
                    type="button"
                    secondary
                    ?disabled=${index === this.orderBy.length - 1}
                    @click=${() => this.moveOrderBy(orderBy.field, 'down')}
                    >${this.labels.moveDown} ${orderBy.field}</vscode-button
                  >
                </li>`;
              })}
            </ol>`
          : nothing}
      </fieldset>
    `;
  }

  private readonly changeField = (event: Event): void => {
    const select = event.currentTarget;
    if (!(select instanceof HTMLElement) || !('value' in select) || typeof select.value !== 'string') return;
    this.fieldName = select.value;
    const current = this.orderBy.find(orderBy => orderBy.field === this.fieldName);
    if (current) this.selectOrderBy(current);
    else {
      this.direction = undefined;
      this.nullOrdering = undefined;
    }
  };

  private readonly changeDirection = (event: Event): void => {
    const select = event.currentTarget;
    if (!(select instanceof VscodeSingleSelect)) return;
    this.direction = select.value === 'ASC' || select.value === 'DESC' ? select.value : undefined;
  };

  private readonly changeNullOrdering = (event: Event): void => {
    const select = event.currentTarget;
    if (!(select instanceof VscodeSingleSelect)) return;
    this.nullOrdering = select.value === 'NULLS FIRST' || select.value === 'NULLS LAST' ? select.value : undefined;
  };

  private readonly addOrUpdate = (): void => {
    if (!this.fieldName) return;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByUpserted',
        orderBy: {
          field: this.fieldName,
          ...(this.direction ? { order: this.direction } : {}),
          ...(this.nullOrdering ? { nulls: this.nullOrdering } : {})
        }
      })
    );
  };

  private readonly removeOrderBy = (fieldName: string): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'OrderByRemoved', fieldName }));
  };

  private readonly removeSelectedOrderBy = (): void => {
    if (this.fieldName) this.removeOrderBy(this.fieldName);
  };

  private readonly moveOrderBy = (fieldName: string, direction: 'up' | 'down'): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'OrderByMoved', fieldName, direction }));
  };

  private selectOrderBy(orderBy: SoqlBuilderState['query']['orderBy'][number]): void {
    this.fieldName = orderBy.field;
    this.direction = orderBy.order;
    this.nullOrdering = orderBy.nulls;
  }

  private clearSelection(): void {
    this.fieldName = '';
    this.direction = undefined;
    this.nullOrdering = undefined;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-builder-order-by': SoqlOrderByElement;
  }
}
