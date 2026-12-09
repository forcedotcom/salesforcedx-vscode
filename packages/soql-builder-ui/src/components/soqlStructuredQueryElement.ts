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
import { relationshipOptions } from '../optionPresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchMultiSelectElement.js';
import './soqlSearchSelectElement.js';

type OpenableSearchSelect = HTMLElement & { readonly open: () => Promise<void> };

// SOQL supports four parent-to-child traversals beneath the root query.
const MAX_SUBQUERY_DEPTH = 4;

export type SoqlStructuredQueryLabels = {
  readonly addSubquery: string;
  readonly cancel: string;
  readonly changeObjectConfirmation: string;
  readonly confirmChangeObject: string;
  readonly confirmRemoveSubquery: string;
  readonly fields: string;
  readonly from: string;
  readonly limit: string;
  readonly orderBy: string;
  readonly removeSubquery: string;
  readonly removeSubqueryConfirmation: string;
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
  @property({ attribute: false })
  public accessor childRelationships: SoqlBuilderState['metadata']['childRelationships'] = [];
  @property({ attribute: false })
  public accessor childRelationshipsByObject: SoqlBuilderState['metadata']['byObjectName'] = {};
  @property({ attribute: false }) public accessor fields: SoqlBuilderState['metadata']['fields'] = [];
  @property({ attribute: false }) public accessor fieldsByObject: SoqlBuilderState['metadata']['byObjectName'] = {};
  @property({ attribute: false }) public accessor objects: SoqlBuilderState['metadata']['objects'] = [];
  @property({ type: Boolean }) public accessor isFieldsLoading = false;
  @property({ attribute: false }) public accessor focusedAddress: SoqlScopeAddress | undefined;
  @property({ attribute: false }) public accessor orderBy: SoqlBuilderState['query']['orderBy'] = [];
  @property({ attribute: false }) public accessor orderByLabels!: SoqlStructuredOrderByLabels;
  @property({ attribute: false }) public accessor query!: SoqlStructuredQuery;

  @state() private accessor addingOrderByAddress: SoqlScopeAddress | undefined;
  @state() private accessor addingSubqueryAddress: SoqlScopeAddress | undefined;
  @state() private accessor expandedQueryActionsAddress: SoqlScopeAddress | undefined;
  @state() private accessor confirmingSubqueryRemovalAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingOrderByField: string | undefined;
  @state() private accessor editingNullOrdering: string | undefined;
  @state() private accessor editingFieldsAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingFromAddress: SoqlScopeAddress | undefined;
  @state() private accessor pendingFromChange:
    | { readonly address: SoqlScopeAddress; readonly objectName: string }
    | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    return this;
  }

  protected override render(): TemplateResult {
    return html`<section class="structured-query" aria-label="Structured query">
      ${this.renderQuery(this.query)}
    </section>`;
  }

  private renderQuery(query: SoqlStructuredQuery): TemplateResult {
    return html`<div class="structured-query-node structured-query-depth-${this.subqueryDepth(query.address)}">
      <div class="structured-query-select-header">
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
        ${this.addressesEqual(query.address, this.editingFieldsAddress)
          ? this.renderFieldsPicker(query)
          : html`<vscode-button
              type="button"
              secondary
              aria-label="Add or remove fields"
              class="structured-query-action"
              data-tooltip="Add or remove fields"
              ?disabled=${this.isFieldsLoading}
              @click=${() => this.startEditingFields(query.address)}
              >+</vscode-button
            >`}
      </div>
      <div class="structured-query-children structured-query-select-items">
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
        ? html`<div class="structured-query-clause-row">
            ${this.addressesEqual(query.address, this.pendingFromChange?.address)
              ? this.renderFromChangeConfirmation(query)
              : this.addressesEqual(query.address, this.editingFromAddress)
                ? this.renderFromPicker(query)
                : html`<button
                    class="structured-query-line structured-query-from scope-green"
                    ?aria-current=${this.addressesEqual([...query.address, { clause: 'from' }], this.focusedAddress)
                      ? 'true'
                      : 'false'}
                    aria-label="Select from ${query.from}"
                    type="button"
                    @click=${() => this.startEditingFrom(query.address)}
                  >
                    <span class="structured-query-keyword">${this.labels.from}</span
                    ><span class="structured-query-bracket" aria-hidden="true">[</span><span>${query.from}</span
                    ><span class="structured-query-bracket" aria-hidden="true">]</span>
                  </button>`}
            ${this.renderQueryActions(query)}
          </div>`
        : ''}
      ${query.orderBy.length > 0 || this.addressesEqual(query.address, this.addingOrderByAddress)
        ? html`<div class="structured-query-order-by-group">
            <div class="structured-query-order-by-prefix">
              <button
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
            </div>
            <div class="structured-query-order-by-expressions">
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
              <div class="structured-query-clause-row structured-query-order-by-suffix">
                <div class="structured-query-line structured-query-close scope-purple">
                  <span class="structured-query-bracket" aria-hidden="true">]</span>
                </div>
                <vscode-button
                  type="button"
                  secondary
                  aria-label="Remove order by"
                  class="structured-query-action"
                  data-tooltip="Remove ORDER BY"
                  ?disabled=${this.isFieldsLoading}
                  @click=${(event: Event) => this.removeOrderByClause(query, event)}
                  >−</vscode-button
                >
              </div>
            </div>
          </div>`
        : ''}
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
      <div class="structured-query-clause-row">
        <div class="structured-query-line structured-query-close scope-blue">
          <span class="structured-query-bracket" aria-hidden="true">]</span>
        </div>
        ${query.address.length > 0
          ? this.addressesEqual(query.address, this.confirmingSubqueryRemovalAddress)
            ? html`<span class="structured-query-confirmation" role="alert">
                <span>${this.labels.removeSubqueryConfirmation}</span>
                <vscode-button type="button" secondary @click=${this.cancelSubqueryRemoval}
                  >${this.labels.cancel}</vscode-button
                >
                <vscode-button type="button" @click=${() => this.removeSubquery(query.address)}
                  >${this.labels.confirmRemoveSubquery}</vscode-button
                >
              </span>`
            : html`<vscode-button
                type="button"
                secondary
                aria-label=${this.labels.removeSubquery}
                class="structured-query-action"
                data-tooltip=${this.labels.removeSubquery}
                @click=${() => this.requestSubqueryRemoval(query)}
                >−</vscode-button
              >`
          : ''}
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
    return html`<div
      class="structured-query-order-controls structured-query-depth-${this.orderByExpressionDepth(query)}"
    >
      <span class="structured-query-bracket" aria-hidden="true">[</span>
      ${this.editingOrderByField === expression.field
        ? this.renderOrderByField(
            expression.field,
            field => {
              this.editingOrderByField = undefined;
              this.replaceOrderBy(query, expression.field, { ...expression, field });
            },
            this.stopEditingOrderByField,
            this.fieldsFor(query)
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

  private renderFieldsPicker(query: SoqlStructuredQuery): TemplateResult {
    const selectedFields = query.fields.flatMap(field => (field.kind === 'field' ? [field.name] : []));
    return html`<soql-search-multi-select
      data-fields-picker
      label=${this.labels.fields}
      ?disabled=${this.isFieldsLoading}
      .options=${this.fieldOptionsFor(query, selectedFields)}
      .value=${selectedFields}
      @change=${(event: Event) => this.updateFields(query, event)}
      @soql-search-multi-select-dismissed=${this.stopEditingFields}
    ></soql-search-multi-select>`;
  }

  private renderFromPicker(query: SoqlStructuredQuery): TemplateResult {
    return html`<soql-search-select
      data-from-picker
      label=${this.labels.from}
      .value=${query.from ?? ''}
      .options=${this.fromOptionsFor(query)}
      @change=${(event: Event) => this.updateFrom(query, event)}
      @soql-search-select-dismissed=${this.stopEditingFrom}
    ></soql-search-select>`;
  }

  private renderFromChangeConfirmation(query: SoqlStructuredQuery): TemplateResult {
    return html`<span class="structured-query-confirmation" role="alert">
      <span>${this.labels.changeObjectConfirmation}</span>
      <vscode-button type="button" secondary @click=${this.cancelFromChange}>${this.labels.cancel}</vscode-button>
      <vscode-button type="button" @click=${() => this.confirmFromChange(query)}
        >${this.labels.confirmChangeObject}</vscode-button
      >
    </span>`;
  }

  private renderQueryActions(query: SoqlStructuredQuery): TemplateResult | undefined {
    const relationships = this.childRelationshipsFor(query.from);
    const canAddSubquery =
      query.from !== undefined && relationships.length > 0 && this.subqueryDepth(query.address) < MAX_SUBQUERY_DEPTH;
    const canAddOrderBy = query.orderBy.length === 0 && !this.addressesEqual(query.address, this.addingOrderByAddress);
    const canAddFilter = !query.where;
    const canAddLimit = query.limit === undefined;
    if (!canAddSubquery && !canAddOrderBy && !canAddFilter && !canAddLimit) return undefined;
    if (!this.addressesEqual(query.address, this.expandedQueryActionsAddress))
      return html`<vscode-button
        class="structured-query-shadow-action structured-query-action"
        type="button"
        secondary
        aria-label="Show query actions"
        data-tooltip="Add a clause"
        @click=${() => this.expandQueryActions(query.address)}
        >…</vscode-button
      >`;
    return html`<div class="structured-query-shadow-actions">
      ${canAddOrderBy
        ? html`<div class="structured-query-shadow-clause scope-purple">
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
          </div>`
        : ''}
      ${canAddSubquery
        ? html`<div
            class="structured-query-shadow-clause scope-blue ${this.addressesEqual(
              query.address,
              this.addingSubqueryAddress
            )
              ? 'structured-query-shadow-clause-active'
              : ''}"
          >
            <span>${this.labels.addSubquery}</span>
            ${this.addressesEqual(query.address, this.addingSubqueryAddress)
              ? html`<soql-search-select
                  data-subquery-picker
                  label=${this.labels.addSubquery}
                  .options=${relationshipOptions(relationships).map(relationship => ({
                    label: relationship.label,
                    value: relationship.name
                  }))}
                  @change=${(event: Event) => this.addSubquery(query, event)}
                  @soql-search-select-dismissed=${this.cancelAddingSubquery}
                ></soql-search-select>`
              : html`<vscode-button
                  class="structured-query-shadow-action structured-query-action"
                  type="button"
                  secondary
                  aria-label="Add subquery"
                  data-tooltip="Add a relationship subquery"
                  @click=${() => this.startAddingSubquery(query.address)}
                  >+</vscode-button
                >`}
          </div>`
        : ''}
      ${canAddFilter
        ? html`<div class="structured-query-shadow-clause scope-yellow">
            <span>${this.labels.where}</span>
            <vscode-button
              class="structured-query-shadow-action structured-query-action"
              type="button"
              secondary
              aria-label="Add filter"
              data-tooltip="Add a filter"
              @click=${() => this.addFilter(query)}
              >+</vscode-button
            >
          </div>`
        : ''}
      ${canAddLimit
        ? html`<div class="structured-query-shadow-clause scope-green">
            <span>${this.labels.limit}</span>
            <vscode-button
              class="structured-query-shadow-action structured-query-action"
              type="button"
              secondary
              aria-label="Add limit"
              data-tooltip="Add a limit"
              @click=${() => this.addLimit(query)}
              >+</vscode-button
            >
          </div>`
        : ''}
    </div>`;
  }

  private renderOrderByDraft(query: SoqlStructuredQuery): TemplateResult {
    return html`<div
      class="structured-query-order-controls structured-query-depth-${this.orderByExpressionDepth(query)}"
    >
      <span class="structured-query-bracket" aria-hidden="true">[</span>${this.renderOrderByField(
        '',
        field => this.addOrderBy(query, field),
        undefined,
        this.fieldsFor(query)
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

  private renderOrderByField(
    value: string,
    onChange: (field: string) => void,
    onDismiss?: () => void,
    fields = this.fields
  ): TemplateResult {
    return html`<soql-search-select
      label="Sort field"
      .value=${value}
      ?disabled=${this.isFieldsLoading}
      .options=${fields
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
    this.expandedQueryActionsAddress = undefined;
    this.addingOrderByAddress = address;
  };

  private readonly expandQueryActions = (address: SoqlScopeAddress): void => {
    this.expandedQueryActionsAddress = address;
  };

  private readonly startAddingSubquery = async (address: SoqlScopeAddress): Promise<void> => {
    this.addingSubqueryAddress = address;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('[data-subquery-picker]')?.open();
  };

  private readonly cancelAddingSubquery = (): void => {
    this.expandedQueryActionsAddress = undefined;
    this.addingSubqueryAddress = undefined;
  };

  private readonly addSubquery = (query: SoqlStructuredQuery, event: Event): void => {
    const select = event.currentTarget;
    if (!(select instanceof HTMLElement) || !('value' in select) || typeof select.value !== 'string' || !query.from)
      return;
    this.addingSubqueryAddress = undefined;
    this.expandedQueryActionsAddress = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'SubqueryAdded',
        childSObject: select.value,
        parentSObject: query.from,
        scopeAddress: query.address
      })
    );
  };

  private readonly addFilter = (query: SoqlStructuredQuery): void => {
    this.expandedQueryActionsAddress = undefined;
    this.focusQuery([...query.address, { clause: 'where' }]);
  };

  private readonly requestSubqueryRemoval = (query: SoqlStructuredQuery): void => {
    if (query.fields.some(field => field.kind === 'subquery')) {
      this.confirmingSubqueryRemovalAddress = query.address;
      return;
    }
    this.removeSubquery(query.address);
  };

  private readonly cancelSubqueryRemoval = (): void => {
    this.confirmingSubqueryRemovalAddress = undefined;
  };

  private readonly removeSubquery = (address: SoqlScopeAddress): void => {
    this.confirmingSubqueryRemovalAddress = undefined;
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'SubqueryRemoved', scopeAddress: address }));
  };

  private readonly addLimit = (query: SoqlStructuredQuery): void => {
    this.expandedQueryActionsAddress = undefined;
    this.focusQuery([...query.address, { clause: 'limit' }]);
  };

  private childRelationshipsFor(from: string | undefined): SoqlBuilderState['metadata']['childRelationships'] {
    if (!from) return [];
    const direct = this.childRelationshipsByObject?.[from.toLocaleLowerCase()]?.childRelationships;
    if (direct) return direct;
    const relationship = Object.values(this.childRelationshipsByObject ?? {})
      .flatMap(metadata => metadata.childRelationships)
      .find(candidate => candidate.relationshipName?.localeCompare(from, undefined, { sensitivity: 'accent' }) === 0);
    return relationship
      ? (this.childRelationshipsByObject?.[relationship.childSObject.toLocaleLowerCase()]?.childRelationships ?? [])
      : [];
  }

  private fieldsFor(query: SoqlStructuredQuery): SoqlBuilderState['metadata']['fields'] {
    if (!query.from) return this.fields;
    const objectName = this.resolveSObjectName(query.from);
    return this.fieldsByObject?.[objectName.toLocaleLowerCase()]?.fields ?? this.fields;
  }

  private fieldOptionsFor(query: SoqlStructuredQuery, selectedFields: readonly string[]) {
    const fields = this.fieldsFor(query);
    const selected = selectedFields.map(name => fields.find(field => field.name === name) ?? { name });
    const remaining = fields
      .filter(field => !selectedFields.includes(field.name))
      .toSorted((left, right) => left.name.localeCompare(right.name));
    return [...selected, ...remaining].map(field => ({ label: field.name, value: field.name }));
  }

  private fromOptionsFor(query: SoqlStructuredQuery) {
    const relationships = query.parentFrom
      ? this.childRelationshipsByObject?.[this.resolveSObjectName(query.parentFrom).toLocaleLowerCase()]
          ?.childRelationships
      : undefined;
    return relationships
      ? relationshipOptions(relationships).map(relationship => ({
          label: relationship.label,
          value: relationship.name
        }))
      : this.objects
          .filter(object => object.queryable)
          .toSorted((left, right) => left.label.localeCompare(right.label) || left.name.localeCompare(right.name))
          .map(object => ({ label: object.label, value: object.name }));
  }

  private resolveSObjectName(name: string): string {
    const relationship = Object.values(this.childRelationshipsByObject ?? {})
      .flatMap(metadata => metadata.childRelationships)
      .find(candidate => candidate.relationshipName?.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0);
    return relationship?.childSObject ?? name;
  }

  private subqueryDepth(address: SoqlScopeAddress): number {
    return address.filter(segment => 'subquery' in segment).length;
  }

  private orderByExpressionDepth(query: SoqlStructuredQuery): number {
    return Math.min(this.subqueryDepth(query.address) + 1, MAX_SUBQUERY_DEPTH);
  }

  private readonly startEditingOrderByField = async (field: string): Promise<void> => {
    this.editingOrderByField = field;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('soql-search-select')?.open();
  };

  private readonly startEditingFields = async (address: SoqlScopeAddress): Promise<void> => {
    this.editingFieldsAddress = address;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('[data-fields-picker]')?.open();
  };

  private readonly startEditingFrom = async (address: SoqlScopeAddress): Promise<void> => {
    this.editingFromAddress = address;
    await this.updateComplete;
    await this.renderRoot.querySelector<OpenableSearchSelect>('[data-from-picker]')?.open();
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

  private readonly stopEditingFields = (): void => {
    this.editingFieldsAddress = undefined;
  };

  private readonly stopEditingFrom = (): void => {
    this.editingFromAddress = undefined;
  };

  private readonly updateFields = (query: SoqlStructuredQuery, event: Event): void => {
    const picker = event.currentTarget;
    if (!(picker instanceof HTMLElement) || !('value' in picker) || !Array.isArray(picker.value)) return;
    const fieldNames = picker.value.filter((value): value is string => typeof value === 'string');
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'FieldsSelected', fieldNames, scopeAddress: query.address }));
  };

  private readonly updateFrom = (query: SoqlStructuredQuery, event: Event): void => {
    const picker = event.currentTarget;
    if (!(picker instanceof HTMLElement) || !('value' in picker) || typeof picker.value !== 'string' || !picker.value)
      return;
    this.editingFromAddress = undefined;
    if (picker.value === query.from) return;
    if (this.hasScopedContent(query)) {
      this.pendingFromChange = { address: query.address, objectName: picker.value };
      return;
    }
    this.selectFrom(query.address, picker.value);
  };

  private readonly cancelFromChange = (): void => {
    this.pendingFromChange = undefined;
  };

  private readonly confirmFromChange = (query: SoqlStructuredQuery): void => {
    const pending = this.pendingFromChange;
    if (!pending || !this.addressesEqual(query.address, pending.address)) return;
    this.pendingFromChange = undefined;
    this.selectFrom(query.address, pending.objectName);
  };

  private readonly selectFrom = (scopeAddress: SoqlScopeAddress, objectName: string): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'ObjectSelected', objectName, scopeAddress }));
  };

  private hasScopedContent(query: SoqlStructuredQuery): boolean {
    return query.fields.length > 0 || query.orderBy.length > 0 || query.where === true || query.limit !== undefined;
  }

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

  private readonly removeOrderByClause = (query: SoqlStructuredQuery, event: Event): void => {
    event.stopPropagation();
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByCleared',
        ...(query.address.length > 0 ? { scopeAddress: query.address } : {})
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
