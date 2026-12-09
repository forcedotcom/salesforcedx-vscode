/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState, SoqlScopeAddress, SoqlStructuredQuery } from '../domain.js';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import { html, LitElement, type TemplateResult } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchSelectElement.js';

type OpenableSearchSelect = HTMLElement & { readonly open: () => Promise<void> };

export type SoqlStructuredQueryLabels = {
  readonly from: string;
  readonly limit: string;
  readonly orderBy: string;
  readonly select: string;
  readonly where: string;
};

export type SoqlStructuredOrderByLabels = {
  readonly ascending: string;
  readonly descending: string;
  readonly loading: string;
  readonly noResults: string;
  readonly nulls: string;
  readonly nullsFirst: string;
  readonly nullsLast: string;
  readonly removeSortField: string;
};

/** Recursively renders the browser-safe logical query tree as semantic lines. */
export class SoqlStructuredQueryElement extends LitElement {
  @property({ attribute: false }) public accessor labels!: SoqlStructuredQueryLabels;
  @property({ attribute: false }) public accessor fields: SoqlBuilderState['metadata']['fields'] = [];
  @property({ type: Boolean }) public accessor isFieldsLoading = false;
  @property({ attribute: false }) public accessor focusedAddress: SoqlScopeAddress | undefined;
  @property({ attribute: false }) public accessor orderBy: SoqlBuilderState['query']['orderBy'] = [];
  @property({ attribute: false }) public accessor orderByLabels!: SoqlStructuredOrderByLabels;
  @property({ attribute: false }) public accessor query!: SoqlStructuredQuery;

  @state() private accessor addingOrderByAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingOrderByField: string | undefined;
  @state() private accessor editingNullOrdering: string | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    return this;
  }

  protected override render(): TemplateResult {
    return html`<section class="structured-query" aria-label="Structured query">
      ${this.renderQuery(this.query)}
    </section>`;
  }

  private renderQuery(query: SoqlStructuredQuery): TemplateResult {
    return html`<div class="structured-query-node">
      <button
        class="structured-query-line structured-query-select scope-blue"
        ?aria-current=${this.addressesEqual(query.address, this.focusedAddress) ? 'true' : 'false'}
        aria-label="Select query"
        type="button"
        @click=${() => this.focusQuery(query.address)}
      >
        <span class="structured-query-bracket" aria-hidden="true">[</span
        ><span class="structured-query-keyword">${this.labels.select}</span>
      </button>
      <div class="structured-query-children">
        ${repeat(
          query.fields,
          (field, index) => `${field.kind}:${field.kind === 'field' ? field.name : index}`,
          field =>
            field.kind === 'field'
              ? html`<button
                  class="structured-query-line structured-query-field scope-blue"
                  ?aria-current=${this.addressesEqual(field.address, this.focusedAddress) ? 'true' : 'false'}
                  aria-label="Select field ${field.name}"
                  type="button"
                  @click=${() => this.focusQuery(field.address)}
                >
                  <span class="structured-query-bracket" aria-hidden="true">[</span><span>${field.name}</span
                  ><span class="structured-query-bracket" aria-hidden="true">]</span>
                </button>`
              : this.renderQuery(field.query)
        )}
      </div>
      ${query.from
        ? html`<button
            class="structured-query-line structured-query-from scope-green"
            ?aria-current=${this.addressesEqual([...query.address, { clause: 'from' }], this.focusedAddress)
              ? 'true'
              : 'false'}
            aria-label="Select from ${query.from}"
            type="button"
            @click=${() => this.focusQuery([...query.address, { clause: 'from' }])}
          >
            <span class="structured-query-keyword">${this.labels.from}</span
            ><span class="structured-query-bracket" aria-hidden="true">[</span><span>${query.from}</span
            ><span class="structured-query-bracket" aria-hidden="true">]</span>
          </button>`
        : ''}
      ${query.orderBy.length > 0 || this.addressesEqual(query.address, this.addingOrderByAddress)
        ? html`<button
              class="structured-query-line structured-query-order-by scope-purple"
              ?aria-current=${this.addressesEqual([...query.address, { clause: 'orderBy' }], this.focusedAddress)
                ? 'true'
                : 'false'}
              aria-label="Select order by"
              type="button"
              @click=${() => this.focusQuery([...query.address, { clause: 'orderBy' }])}
            >
              <span class="structured-query-keyword">${this.labels.orderBy}</span
              ><span class="structured-query-bracket" aria-hidden="true">[</span>
            </button>
            <div class="structured-query-children">
              ${html`${repeat(
                query.orderBy,
                expression => expression.field,
                expression => this.renderOrderByExpression(query, expression)
              )}
              ${this.addressesEqual(query.address, this.addingOrderByAddress) ? this.renderOrderByDraft(query) : ''}
              ${query.orderBy.length > 0
                ? html`<vscode-button
                    type="button"
                    secondary
                    aria-label="Append sort field"
                    title="Add a sort field"
                    ?disabled=${this.isFieldsLoading}
                    @click=${() => this.startAddingOrderBy(query.address)}
                    >+</vscode-button
                  >`
                : ''}`}
            </div>
            <div class="structured-query-line structured-query-close scope-purple">
              <span class="structured-query-bracket" aria-hidden="true">]</span>
            </div>`
        : html`<div class="structured-query-shadow-clause scope-purple">
            <span>${this.labels.orderBy}</span>
            <vscode-button
              class="structured-query-shadow-action structured-query-action"
              type="button"
              secondary
              aria-label="Add order by"
              data-tooltip="Add a sort field"
              ?disabled=${this.isFieldsLoading}
              @click=${() => this.startAddingOrderBy(query.address)}
              >+</vscode-button
            >
          </div>`}
      ${query.where
        ? html`<button
            class="structured-query-line structured-query-where scope-yellow"
            ?aria-current=${this.addressesEqual([...query.address, { clause: 'where' }], this.focusedAddress)
              ? 'true'
              : 'false'}
            aria-label="Select where"
            type="button"
            @click=${() => this.focusQuery([...query.address, { clause: 'where' }])}
          >
            <span class="structured-query-keyword">${this.labels.where}</span>
          </button>`
        : query.address.length === 0
          ? html`<div class="structured-query-shadow-clause scope-yellow">
              <span>${this.labels.where}</span>
              <vscode-button
                class="structured-query-shadow-action structured-query-action"
                type="button"
                secondary
                aria-label="Add filter"
                data-tooltip="Add a filter"
                @click=${() => this.focusQuery([...query.address, { clause: 'where' }])}
                >+</vscode-button
              >
            </div>`
          : ''}
      ${query.limit !== undefined
        ? html`<button
            class="structured-query-line structured-query-limit scope-green"
            ?aria-current=${this.addressesEqual([...query.address, { clause: 'limit' }], this.focusedAddress)
              ? 'true'
              : 'false'}
            aria-label="Select limit ${query.limit}"
            type="button"
            @click=${() => this.focusQuery([...query.address, { clause: 'limit' }])}
          >
            <span class="structured-query-keyword">${this.labels.limit}</span><span>${query.limit}</span>
          </button>`
        : ''}
      <div class="structured-query-line structured-query-close scope-blue">
        <span class="structured-query-bracket" aria-hidden="true">]</span>
      </div>
    </div>`;
  }

  private readonly focusQuery = (address: SoqlScopeAddress): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'ScopeFocused', address }));
  };

  private readonly addressesEqual = (left: SoqlScopeAddress, right: SoqlScopeAddress | undefined): boolean =>
    left.length === right?.length &&
    left.every((segment, index) => JSON.stringify(segment) === JSON.stringify(right?.[index]));

  private renderOrderByExpression(
    query: SoqlStructuredQuery,
    expression: SoqlBuilderState['query']['orderBy'][number]
  ): TemplateResult {
    return html`<div class="structured-query-order-controls scope-purple">
      <span class="structured-query-bracket" aria-hidden="true">[</span>
      ${this.editingOrderByField === expression.field
        ? this.renderOrderByField(
            expression.field,
            field => {
              this.editingOrderByField = undefined;
              this.replaceOrderBy(query, expression.field, { ...expression, field });
            },
            this.stopEditingOrderByField
          )
        : html`<vscode-button
            type="button"
            secondary
            aria-label="Change sort field ${expression.field}"
            class="structured-query-action"
            data-tooltip="Change sort field ${expression.field}"
            ?disabled=${this.isFieldsLoading}
            @click=${() => this.startEditingOrderByField(expression.field)}
            >${expression.field}</vscode-button
          >`}
      <vscode-button
        type="button"
        secondary
        aria-label="Toggle ${expression.field} sort direction; current ${expression.order ?? 'ASC'}"
        class="structured-query-action"
        data-tooltip=${expression.order === 'DESC'
          ? `Sort ${expression.field} ascending`
          : `Sort ${expression.field} descending`}
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.toggleOrderByDirection(query, expression)}
        >${expression.order === 'DESC' ? '↓' : '↑'}</vscode-button
      >
      ${this.editingNullOrdering === expression.field
        ? this.renderNullOrderingPicker(query, expression)
        : html`<vscode-button
            type="button"
            secondary
            aria-label="Change null ordering for ${expression.field}; current ${expression.nulls ?? 'none'}"
            class="structured-query-action"
            data-tooltip="Change null ordering for ${expression.field}"
            ?disabled=${this.isFieldsLoading}
            @click=${() => this.startEditingNullOrdering(expression.field)}
            >${expression.nulls ?? this.orderByLabels.nulls}</vscode-button
          >`}
      <vscode-button
        type="button"
        secondary
        aria-label="${this.orderByLabels.removeSortField} ${expression.field}"
        class="structured-query-action"
        data-tooltip="Remove ${expression.field} from ORDER BY"
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.removeOrderBy(query, expression.field)}
        >−</vscode-button
      >
      <span class="structured-query-bracket" aria-hidden="true">]</span>
    </div>`;
  }

  private renderOrderByDraft(query: SoqlStructuredQuery): TemplateResult {
    return html`<div class="structured-query-order-controls scope-purple">
      <span class="structured-query-bracket" aria-hidden="true">[</span>${this.renderOrderByField('', field =>
        this.addOrderBy(query, field)
      )}
      <vscode-button
        type="button"
        secondary
        aria-label="Cancel new sort field"
        class="structured-query-action"
        data-tooltip="Cancel new sort field"
        @click=${this.cancelAddingOrderBy}
        >−</vscode-button
      >
      <span class="structured-query-bracket" aria-hidden="true">]</span>
    </div>`;
  }

  private renderOrderByField(value: string, onChange: (field: string) => void, onDismiss?: () => void): TemplateResult {
    return html`<soql-search-select
      label="Sort field"
      .value=${value}
      ?disabled=${this.isFieldsLoading}
      .options=${this.fields
        .filter(field => field.sortable)
        .toSorted((left, right) => left.name.localeCompare(right.name))
        .map(field => ({ label: field.name, value: field.name }))}
      @change=${(event: Event) => {
        const target = event.currentTarget;
        if (target instanceof HTMLElement && 'value' in target && typeof target.value === 'string' && target.value)
          onChange(target.value);
      }}
      @soql-search-select-dismissed=${onDismiss}
    ></soql-search-select>`;
  }

  private renderNullOrderingPicker(
    query: SoqlStructuredQuery,
    expression: SoqlBuilderState['query']['orderBy'][number]
  ): TemplateResult {
    return html`<soql-search-select
      label="Null ordering for ${expression.field}"
      .value=${expression.nulls ?? 'NONE'}
      ?disabled=${this.isFieldsLoading}
      .options=${[
        { label: this.orderByLabels.nulls, value: 'NONE' },
        { label: this.orderByLabels.nullsFirst, value: 'NULLS FIRST' },
        { label: this.orderByLabels.nullsLast, value: 'NULLS LAST' }
      ]}
      @change=${(event: Event) => {
        const target = event.currentTarget;
        if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
        this.editingNullOrdering = undefined;
        const nulls = target.value === 'NULLS FIRST' || target.value === 'NULLS LAST' ? target.value : undefined;
        this.replaceOrderBy(query, expression.field, { ...expression, ...(nulls ? { nulls } : {}) });
      }}
      @soql-search-select-dismissed=${this.stopEditingNullOrdering}
    ></soql-search-select>`;
  }

  private readonly startAddingOrderBy = (address: SoqlScopeAddress): void => {
    this.addingOrderByAddress = address;
  };

  private readonly startEditingOrderByField = async (field: string): Promise<void> => {
    this.editingOrderByField = field;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('soql-search-select')?.open();
  };

  private readonly startEditingNullOrdering = async (field: string): Promise<void> => {
    this.editingNullOrdering = field;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('soql-search-select')?.open();
  };

  private readonly stopEditingOrderByField = (): void => {
    this.editingOrderByField = undefined;
  };

  private readonly stopEditingNullOrdering = (): void => {
    this.editingNullOrdering = undefined;
  };

  private readonly cancelAddingOrderBy = (): void => {
    this.addingOrderByAddress = undefined;
  };

  private readonly addOrderBy = (query: SoqlStructuredQuery, field: string): void => {
    this.addingOrderByAddress = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByUpserted',
        orderBy: { field },
        ...(query.address.length > 0 ? { scopeAddress: query.address, scopeOrderBy: query.orderBy } : {})
      })
    );
  };

  private readonly replaceOrderBy = (
    query: SoqlStructuredQuery,
    previousFieldName: string,
    orderBy: SoqlBuilderState['query']['orderBy'][number]
  ): void => {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByReplaced',
        previousFieldName,
        orderBy,
        ...(query.address.length > 0 ? { scopeAddress: query.address, scopeOrderBy: query.orderBy } : {})
      })
    );
  };

  private readonly removeOrderBy = (query: SoqlStructuredQuery, fieldName: string): void => {
    if (this.editingOrderByField === fieldName) this.editingOrderByField = undefined;
    if (this.editingNullOrdering === fieldName) this.editingNullOrdering = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByRemoved',
        fieldName,
        ...(query.address.length > 0 ? { scopeAddress: query.address, scopeOrderBy: query.orderBy } : {})
      })
    );
  };

  private readonly toggleOrderByDirection = (
    query: SoqlStructuredQuery,
    expression: SoqlBuilderState['query']['orderBy'][number]
  ): void => {
    this.replaceOrderBy(query, expression.field, {
      ...expression,
      order: expression.order === 'DESC' ? 'ASC' : 'DESC'
    });
  };
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-structured-query': SoqlStructuredQueryElement;
  }
}
