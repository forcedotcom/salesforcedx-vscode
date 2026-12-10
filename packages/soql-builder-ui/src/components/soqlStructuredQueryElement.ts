/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  SoqlBuilderState,
  SoqlScopeAddress,
  SoqlStructuredQuery,
  SoqlStructuredWhere,
  SoqlWhereLeaf,
  SoqlWhereNode
} from '../domain.js';
import { getOperatorValidator, SObjectFieldType, type UiOperatorValue } from '@salesforce/soql-model';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import '@vscode-elements/elements/dist/vscode-single-select/index.js';
import '@vscode-elements/elements/dist/vscode-textfield/index.js';
import { html, LitElement, type TemplateResult } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';
import { relationshipOptions, selectedFirstOptions } from '../optionPresentation.js';
import {
  displayWhereValue,
  isWhereOperatorValue,
  operatorForCondition,
  validateWhereCondition,
  whereOperatorOptions
} from '../wherePresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchMultiSelectElement.js';
import './soqlSearchSelectElement.js';

type OpenableSearchSelect = HTMLElement & { readonly open: () => Promise<void> };
type WhereLeafPath = readonly ('left' | 'right' | 'condition')[];
type WhereLeafDraft = {
  readonly fieldName: string;
  readonly operator: UiOperatorValue;
  readonly path: WhereLeafPath;
  readonly queryAddress: SoqlScopeAddress;
  readonly value: string;
};
type PendingWhereCondition = {
  readonly address: SoqlScopeAddress;
  readonly root: SoqlWhereNode;
};

type IndexedWhereLeaf = { readonly condition: SoqlWhereLeaf; readonly path: WhereLeafPath };
type WhereCompositionDraft = { readonly address: SoqlScopeAddress; readonly value: string };

type WhereCompositionParse =
  | { readonly _tag: 'Valid'; readonly root: SoqlWhereNode }
  | { readonly _tag: 'Invalid'; readonly message: string };
type CollapsibleClause = 'select' | 'orderBy' | 'where';

const parameterizedRelativeDatePrefixes = [
  'LAST_N_DAYS:',
  'NEXT_N_DAYS:',
  'LAST_N_WEEKS:',
  'NEXT_N_WEEKS:',
  'LAST_N_MONTHS:',
  'NEXT_N_MONTHS:',
  'LAST_N_QUARTERS:',
  'NEXT_N_QUARTERS:',
  'LAST_N_YEARS:',
  'NEXT_N_YEARS:',
  'LAST_N_FISCAL_QUARTERS:',
  'LAST_N_FISCAL_YEARS:',
  'NEXT_N_FISCAL_QUARTERS:',
  'NEXT_N_FISCAL_YEARS:'
] as const;

const relativeDateLiteralOptions = [
  { label: 'Manual date or literal', value: '' },
  { label: 'Today — TODAY', value: 'TODAY' },
  { label: 'Yesterday — YESTERDAY', value: 'YESTERDAY' },
  { label: 'Tomorrow — TOMORROW', value: 'TOMORROW' },
  { label: 'Last week — LAST_WEEK', value: 'LAST_WEEK' },
  { label: 'This week — THIS_WEEK', value: 'THIS_WEEK' },
  { label: 'Next week — NEXT_WEEK', value: 'NEXT_WEEK' },
  { label: 'Last month — LAST_MONTH', value: 'LAST_MONTH' },
  { label: 'This month — THIS_MONTH', value: 'THIS_MONTH' },
  { label: 'Next month — NEXT_MONTH', value: 'NEXT_MONTH' },
  { label: 'Last 90 days — LAST_90_DAYS', value: 'LAST_90_DAYS' },
  { label: 'Next 90 days — NEXT_90_DAYS', value: 'NEXT_90_DAYS' },
  { label: 'Last quarter — LAST_QUARTER', value: 'LAST_QUARTER' },
  { label: 'This quarter — THIS_QUARTER', value: 'THIS_QUARTER' },
  { label: 'Next quarter — NEXT_QUARTER', value: 'NEXT_QUARTER' },
  { label: 'Last year — LAST_YEAR', value: 'LAST_YEAR' },
  { label: 'This year — THIS_YEAR', value: 'THIS_YEAR' },
  { label: 'Next year — NEXT_YEAR', value: 'NEXT_YEAR' },
  { label: 'Last fiscal quarter — LAST_FISCAL_QUARTER', value: 'LAST_FISCAL_QUARTER' },
  { label: 'Current fiscal quarter — THIS_FISCAL_QUARTER', value: 'THIS_FISCAL_QUARTER' },
  { label: 'Next fiscal quarter — NEXT_FISCAL_QUARTER', value: 'NEXT_FISCAL_QUARTER' },
  { label: 'Last fiscal year — LAST_FISCAL_YEAR', value: 'LAST_FISCAL_YEAR' },
  { label: 'Current fiscal year — THIS_FISCAL_YEAR', value: 'THIS_FISCAL_YEAR' },
  { label: 'Next fiscal year — NEXT_FISCAL_YEAR', value: 'NEXT_FISCAL_YEAR' },
  { label: 'Last N days', value: parameterizedRelativeDatePrefixes[0] },
  { label: 'Next N days', value: parameterizedRelativeDatePrefixes[1] },
  { label: 'Last N weeks', value: parameterizedRelativeDatePrefixes[2] },
  { label: 'Next N weeks', value: parameterizedRelativeDatePrefixes[3] },
  { label: 'Last N months', value: parameterizedRelativeDatePrefixes[4] },
  { label: 'Next N months', value: parameterizedRelativeDatePrefixes[5] },
  { label: 'Last N quarters', value: parameterizedRelativeDatePrefixes[6] },
  { label: 'Next N quarters', value: parameterizedRelativeDatePrefixes[7] },
  { label: 'Last N years', value: parameterizedRelativeDatePrefixes[8] },
  { label: 'Next N years', value: parameterizedRelativeDatePrefixes[9] },
  { label: 'Last N fiscal quarters', value: parameterizedRelativeDatePrefixes[10] },
  { label: 'Next N fiscal quarters', value: parameterizedRelativeDatePrefixes[12] },
  { label: 'Last N fiscal years', value: parameterizedRelativeDatePrefixes[11] },
  { label: 'Next N fiscal years', value: parameterizedRelativeDatePrefixes[13] }
] as const;

// SOQL supports four parent-to-child traversals beneath the root query.
const MAX_SUBQUERY_DEPTH = 4;

export type SoqlStructuredQueryLabels = {
  readonly addSubquery: string;
  readonly cancel: string;
  readonly changeObjectConfirmation: string;
  readonly confirmChangeObject: string;
  readonly confirmRemoveSubquery: string;
  readonly dateTimeValuePlaceholder: string;
  readonly dateValuePlaceholder: string;
  readonly fields: string;
  readonly field: string;
  readonly from: string;
  readonly limit: string;
  readonly orderBy: string;
  readonly operator: string;
  readonly removeFilter: string;
  readonly removeSubquery: string;
  readonly removeSubqueryConfirmation: string;
  readonly saveFilter: string;
  readonly select: string;
  readonly value: string;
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
  @state() private accessor editingWhereLeaf: WhereLeafDraft | undefined;
  @state() private accessor addingWhereAddress: SoqlScopeAddress | undefined;
  @state() private accessor newWhereLeaf: WhereLeafDraft | undefined;
  @state() private accessor appendingWhereCondition: PendingWhereCondition | undefined;
  @state() private accessor whereCompositionDraft: WhereCompositionDraft | undefined;
  @state() private accessor collapsedClauseKeys: readonly string[] = [];

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    return this;
  }

  protected override render(): TemplateResult {
    return html`<section class="structured-query" aria-label="Structured query">
      ${this.renderQuery(this.query)}
    </section>`;
  }

  private renderQuery(query: SoqlStructuredQuery): TemplateResult {
    const isSelectCollapsed = this.isClauseCollapsed(query.address, 'select');
    return html`<div class="structured-query-node structured-query-depth-${this.subqueryDepth(query.address)}">
      <div class="structured-query-select-header">
        <button
          class="structured-query-line structured-query-select structured-query-action"
          aria-label=${isSelectCollapsed ? 'Expand select' : 'Collapse select'}
          data-tooltip=${isSelectCollapsed
            ? 'Expand SELECT fields and subqueries'
            : 'Collapse SELECT fields and subqueries'}
          type="button"
          @click=${() =>
            isSelectCollapsed
              ? this.expandClause(query.address, 'select')
              : this.collapseClause(query.address, 'select')}
        >
          <span class="structured-query-keyword">${this.labels.select}</span>
        </button>
        ${isSelectCollapsed
          ? html`<span class="structured-query-collapsed-marker" aria-label="Collapsed">…</span>`
          : ''}
      </div>
      ${isSelectCollapsed
        ? ''
        : html`<div class="structured-query-children structured-query-select-items">
            ${repeat(
              query.fields,
              (field, index) => `${field.kind}:${field.kind === 'field' ? field.name : index}`,
              field =>
                field.kind === 'field'
                  ? html`<button
                      class="structured-query-line structured-query-field"
                      ?aria-current=${this.addressesEqual(field.address, this.focusedAddress) ? 'true' : 'false'}
                      aria-label="Select field ${field.name}"
                      type="button"
                      @click=${() => this.focusQuery(field.address)}
                    >
                      <span>${field.name}</span>
                    </button>`
                  : this.renderQuery(field.query)
            )}${this.addressesEqual(query.address, this.editingFieldsAddress)
              ? this.renderFieldsPicker(query)
              : html`<vscode-button
                  type="button"
                  secondary
                  aria-label="Add or remove fields"
                  class="structured-query-action"
                  data-tooltip="Add or remove fields"
                  ?disabled=${this.isFieldsLoading}
                  @click=${() => this.startEditingFields(query.address)}
                  >✎</vscode-button
                >`}
          </div>`}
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
                    <span class="structured-query-keyword">${this.labels.from}</span><span>${query.from}</span>
                  </button>`}
            ${this.renderQueryActions(query)}
          </div>`
        : ''}
      ${query.orderBy.length > 0 && this.isClauseCollapsed(query.address, 'orderBy')
        ? this.renderCollapsedClause(query, 'orderBy')
        : query.orderBy.length > 0 || this.addressesEqual(query.address, this.addingOrderByAddress)
          ? html`<div class="structured-query-order-by-group">
              <div class="structured-query-order-by-prefix">
                <button
                  class="structured-query-line structured-query-order-by structured-query-action scope-purple"
                  aria-label="Collapse order by"
                  data-tooltip="Collapse ORDER BY"
                  type="button"
                  @click=${() => this.collapseClause(query.address, 'orderBy')}
                >
                  <span class="structured-query-keyword">${this.labels.orderBy}</span>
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
                  <vscode-button
                    type="button"
                    secondary
                    aria-label="Remove order by"
                    class="structured-query-action"
                    data-tooltip="Remove ORDER BY"
                    ?disabled=${this.isFieldsLoading}
                    @click=${(event: Event) => this.removeOrderByClause(query, event)}
                    >×</vscode-button
                  >
                </div>
              </div>
            </div>`
          : ''}
      ${query.where && this.isClauseCollapsed(query.address, 'where')
        ? this.renderCollapsedClause(query, 'where')
        : query.where
          ? this.renderWhere(query, query.where)
          : this.addressesEqual(query.address, this.addingWhereAddress)
            ? this.renderWhereDraft(query)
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
      ${query.address.length > 0
        ? html`<div class="structured-query-clause-row">
            ${this.addressesEqual(query.address, this.confirmingSubqueryRemovalAddress)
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
                  >×</vscode-button
                >`}
          </div>`
        : ''}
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
        >×</vscode-button
      >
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

  private renderWhere(query: SoqlStructuredQuery, where: SoqlStructuredWhere): TemplateResult {
    return html`<div class="structured-query-where-group scope-yellow">
      <button
        class="structured-query-line structured-query-where structured-query-action"
        aria-label="Collapse filter"
        data-tooltip="Collapse filter"
        type="button"
        @click=${() => this.collapseClause(query.address, 'where')}
      >
        <span class="structured-query-keyword">${this.labels.where}</span>
      </button>
      <div class="structured-query-where-expression">
        ${where.kind === 'unsupported'
          ? html`<span class="structured-query-where-unsupported">${where.source}</span>`
          : this.renderWhereRows(query, where)}
      </div>
      ${where.kind === 'unsupported'
        ? ''
        : html`${this.indexWhereLeaves(where).length > 1 ? this.renderWhereCompositionEditor(query, where) : ''}`}
      <vscode-button
        type="button"
        secondary
        aria-label="Remove entire filter"
        class="structured-query-action"
        data-tooltip="Remove entire filter"
        @click=${() => this.removeWhere(query.address)}
        >×</vscode-button
      >
    </div>`;
  }

  private renderCollapsedClause(query: SoqlStructuredQuery, clause: CollapsibleClause): TemplateResult {
    const summary = clause === 'orderBy' ? this.orderBySummary(query) : this.whereSummary(query.where!);
    const label = clause === 'orderBy' ? this.labels.orderBy : this.labels.where;
    const action = clause === 'orderBy' ? 'Expand order by' : 'Expand filter';
    return html`<div class="structured-query-collapsed-clause scope-${clause === 'orderBy' ? 'purple' : 'yellow'}">
      <button
        class="structured-query-line structured-query-collapsed-clause-label structured-query-action"
        type="button"
        aria-label=${action}
        data-tooltip=${action}
        @click=${() => this.expandClause(query.address, clause)}
      >
        <span class="structured-query-keyword">${label}</span></button
      ><span class="structured-query-collapsed-marker" aria-label="Collapsed">…</span>
      <span class="structured-query-collapsed-summary">${summary}</span>
    </div>`;
  }

  private renderWhereRows(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    const hasPendingComposition = this.hasPendingWhereComposition(query, where);
    return html`<ol class="structured-query-where-rows">
      ${this.indexWhereLeaves(where).map(
        ({ condition, path }, index) =>
          html`<li>
            <span class="structured-query-where-row-number">${index + 1}.</span>
            ${this.renderWhereLeaf(query, condition, path, hasPendingComposition)}
          </li>`
      )}
      <li class="structured-query-where-add-row">
        <span class="structured-query-where-row-number" aria-hidden="true"></span>
        ${this.isAppendingWhereCondition(query.address)
          ? this.renderAppendedWhereDraft(query)
          : html`<vscode-button
              type="button"
              secondary
              aria-label="Add another condition to this filter"
              class="structured-query-action"
              data-tooltip="Add another condition to this filter"
              ?disabled=${hasPendingComposition}
              @click=${() => this.startAppendingWhereCondition(query, where)}
              >+ condition</vscode-button
            >`}
      </li>
    </ol>`;
  }

  private renderWhereCompositionEditor(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    const draft = this.whereCompositionDraftFor(query, where);
    const parse = this.parseWhereComposition(
      draft.value,
      this.indexWhereLeaves(where).map(entry => entry.condition)
    );
    const hasPendingComposition = this.hasPendingWhereComposition(query, where);
    return html`<div class="structured-query-where-composition">
      <label>
        <span>Combine conditions</span>
        <vscode-textfield
          aria-label="Combine numbered filter conditions"
          .value=${draft.value}
          ?invalid=${parse._tag === 'Invalid'}
          @input=${this.changeWhereComposition}
        ></vscode-textfield>
      </label>
      <vscode-button
        type="button"
        secondary
        aria-label="Apply filter composition"
        data-tooltip="Apply the AND, OR, NOT, and parentheses expression"
        ?disabled=${parse._tag !== 'Valid' || !hasPendingComposition}
        @click=${() => this.applyWhereComposition(query, parse)}
        >✓</vscode-button
      >
      <vscode-button
        type="button"
        secondary
        aria-label="Reset filter composition"
        data-tooltip="Reset to the current filter expression"
        ?disabled=${!hasPendingComposition}
        @click=${() => this.resetWhereComposition(query, where)}
        >↺</vscode-button
      >
      ${parse._tag === 'Invalid'
        ? html`<span class="structured-query-where-validation" role="alert">${parse.message}</span>`
        : hasPendingComposition
          ? html`<span class="structured-query-where-validation" role="status"
              >Apply or reset the composition before editing condition rows.</span
            >`
          : ''}
    </div>`;
  }

  private renderWhereDraft(query: SoqlStructuredQuery): TemplateResult {
    const draft = this.newWhereLeaf ?? this.blankWhereLeafDraft(query.address);
    return html`<div class="structured-query-where-group scope-yellow">
      <div class="structured-query-line structured-query-where">
        <span class="structured-query-keyword">${this.labels.where}</span>
      </div>
      <div class="structured-query-where-expression">${this.renderWhereLeafEditor(query, draft, true)}</div>
    </div>`;
  }

  private renderWhereLeaf(
    query: SoqlStructuredQuery,
    condition: SoqlWhereLeaf,
    path: WhereLeafPath,
    disabled = false
  ): TemplateResult {
    const editing = this.isEditingWhereLeaf(query.address, path);
    if (editing) return this.renderWhereLeafEditor(query, editing);
    return html`<span class="structured-query-where-leaf"
      ><button
        class="structured-query-where-leaf-button"
        aria-label="Edit filter condition ${this.describeWhereNode(condition)}"
        data-tooltip="Edit filter condition ${this.describeWhereNode(condition)}"
        ?disabled=${disabled}
        type="button"
        @click=${() => this.startEditingWhereLeaf(query, condition, path)}
      >
        ${condition.field.fieldName}<span>${condition.operator}</span
        ><span>${displayWhereValue(condition)}</span></button
      ><vscode-button
        type="button"
        secondary
        aria-label="Remove filter condition ${this.describeWhereNode(condition)}"
        data-tooltip="Remove filter condition ${this.describeWhereNode(condition)}"
        ?disabled=${disabled}
        @click=${() => this.removeWhereLeaf(query, path)}
        >×</vscode-button
      ></span
    >`;
  }

  private describeWhereNode(node: SoqlWhereNode): string {
    if (node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList')
      return `${node.field.fieldName} ${node.operator} ${displayWhereValue(node)}`;
    if (node.kind === 'not') return `NOT (${this.describeWhereNode(node.condition)})`;
    if (node.kind === 'nested') return `(${this.describeWhereNode(node.condition)})`;
    if (node.kind === 'andOr')
      return `${this.describeWhereNode(node.left)} ${node.andOr} ${this.describeWhereNode(node.right)}`;
    return '';
  }

  private indexWhereLeaves(node: SoqlWhereNode, path: WhereLeafPath = []): readonly IndexedWhereLeaf[] {
    if (node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList')
      return [{ condition: node, path }];
    if (node.kind === 'andOr')
      return [
        ...this.indexWhereLeaves(node.left, [...path, 'left']),
        ...this.indexWhereLeaves(node.right, [...path, 'right'])
      ];
    if (node.kind === 'nested' || node.kind === 'not')
      return this.indexWhereLeaves(node.condition, [...path, 'condition']);
    return [];
  }

  private whereCompositionDraftFor(query: SoqlStructuredQuery, where: SoqlWhereNode): WhereCompositionDraft {
    const current = this.whereCompositionDraft;
    if (current && this.addressesEqual(current.address, query.address)) return current;
    return { address: query.address, value: this.serializeWhereComposition(where) };
  }

  private hasPendingWhereComposition(query: SoqlStructuredQuery, where: SoqlWhereNode): boolean {
    const draft = this.whereCompositionDraft;
    return (
      draft !== undefined &&
      this.addressesEqual(draft.address, query.address) &&
      draft.value !== this.serializeWhereComposition(where)
    );
  }

  private serializeWhereComposition(where: SoqlWhereNode): string {
    const leaves = this.indexWhereLeaves(where);
    const numbers = new Map(leaves.map(({ condition }, index) => [condition, index + 1]));
    const serialize = (node: SoqlWhereNode, parentPrecedence = 0): string => {
      if (node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList')
        return String(numbers.get(node));
      if (node.kind === 'not') {
        const condition = serialize(node.condition, 3);
        return `NOT ${condition}`;
      }
      if (node.kind === 'nested') return `(${serialize(node.condition)})`;
      if (node.kind === 'andOr') {
        const precedence = node.andOr === 'AND' ? 2 : 1;
        const expression = `${serialize(node.left, precedence)} ${node.andOr} ${serialize(node.right, precedence)}`;
        return precedence < parentPrecedence ? `(${expression})` : expression;
      }
      return '';
    };
    return serialize(where);
  }

  private parseWhereComposition(value: string, leaves: readonly SoqlWhereLeaf[]): WhereCompositionParse {
    const tokens = value.match(/\d+|AND|OR|NOT|[()]/giu)?.map(token => token.toUpperCase()) ?? [];
    if (tokens.join('') !== value.replaceAll(/\s+/gu, '').toUpperCase())
      return { _tag: 'Invalid', message: 'Use condition numbers, AND, OR, NOT, and parentheses.' };
    let index = 0;
    const current = (): string | undefined => tokens[index];
    const consume = (): string | undefined => tokens[index++];
    const parsePrimary = (): SoqlWhereNode | undefined => {
      if (current() === '(') {
        consume();
        const condition = parseOr();
        if (!condition || consume() !== ')') return undefined;
        return { kind: 'nested', condition };
      }
      const conditionNumber = Number(consume());
      return Number.isInteger(conditionNumber) && conditionNumber > 0 ? leaves[conditionNumber - 1] : undefined;
    };
    const parseNot = (): SoqlWhereNode | undefined => {
      if (current() === 'NOT') {
        consume();
        const condition = parseNot();
        return condition ? { kind: 'not', condition } : undefined;
      }
      return parsePrimary();
    };
    const parseAnd = (): SoqlWhereNode | undefined => {
      let left = parseNot();
      while (left && current() === 'AND') {
        consume();
        const right = parseNot();
        left = right ? { kind: 'andOr', andOr: 'AND', left, right } : undefined;
      }
      return left;
    };
    const parseOr = (): SoqlWhereNode | undefined => {
      let left = parseAnd();
      while (left && current() === 'OR') {
        consume();
        const right = parseAnd();
        left = right ? { kind: 'andOr', andOr: 'OR', left, right } : undefined;
      }
      return left;
    };
    const root = parseOr();
    return root && index === tokens.length
      ? { _tag: 'Valid', root }
      : { _tag: 'Invalid', message: 'Enter a valid expression such as 1 AND NOT (2 OR 3).' };
  }

  private readonly changeWhereComposition = (event: Event): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    this.whereCompositionDraft = { address: this.query.address, value: target.value };
  };

  private readonly applyWhereComposition = (query: SoqlStructuredQuery, parse: WhereCompositionParse): void => {
    if (parse._tag !== 'Valid') return;
    this.whereCompositionDraft = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        root: parse.root,
        ...(query.address.length > 0 ? { scopeAddress: query.address } : {})
      })
    );
  };

  private readonly resetWhereComposition = (query: SoqlStructuredQuery, where: SoqlWhereNode): void => {
    this.whereCompositionDraft = { address: query.address, value: this.serializeWhereComposition(where) };
  };

  private renderAppendedWhereDraft(query: SoqlStructuredQuery): TemplateResult {
    const draft = this.newWhereLeaf ?? this.blankWhereLeafDraft(query.address);
    return this.renderWhereLeafEditor(query, draft, true);
  }

  private renderWhereLeafEditor(query: SoqlStructuredQuery, draft: WhereLeafDraft, isNew = false): TemplateResult {
    const validation = validateWhereCondition(this.fieldsFor(query), draft.fieldName, draft.operator, draft.value);
    const operatorOptions = this.whereOperatorOptionsFor(query, draft.fieldName);
    const dateFieldType = this.dateFieldType(query, draft.fieldName);
    const validationMessage =
      validation._tag === 'Invalid' ? (validation.criteriaError ?? validation.operatorError) : undefined;
    const relativeDateLiteral = this.relativeDateLiteralFor(draft.value);
    const relativeDateAmount = relativeDateLiteral ? draft.value.slice(relativeDateLiteral.length) : '';
    return html`<span class="structured-query-where-leaf structured-query-where-leaf-editor"
      ><soql-search-select
        data-where-field-picker=${isNew ? 'new' : 'existing'}
        label=${this.labels.field}
        ?disabled=${this.isFieldsLoading}
        .value=${draft.fieldName}
        .options=${selectedFirstOptions(
          [draft.fieldName],
          this.fieldsFor(query).filter(field => field.filterable)
        ).map(field => ({ label: field.name, value: field.name }))}
        @change=${(event: Event) => this.changeWhereLeafField(event, isNew ? draft : undefined)}
      ></soql-search-select
      ><vscode-single-select
        aria-label=${this.labels.operator}
        .value=${draft.operator}
        ?disabled=${this.isFieldsLoading}
        @change=${(event: Event) => this.changeWhereLeafOperator(event, isNew ? draft : undefined)}
        >${operatorOptions.map(
          option => html`<vscode-option value=${option.value}>${option.displayValue}</vscode-option>`
        )}</vscode-single-select
      >${dateFieldType
        ? html`<vscode-single-select
            aria-label="Relative date literal"
            .value=${relativeDateLiteral ?? ''}
            ?disabled=${this.isFieldsLoading}
            @change=${(event: Event) => this.changeWhereRelativeDateLiteral(event, isNew ? draft : undefined)}
            >${relativeDateLiteralOptions.map(
              option => html`<vscode-option value=${option.value}>${option.label}</vscode-option>`
            )}</vscode-single-select
          >`
        : ''}<vscode-textfield
        aria-label=${this.labels.value}
        data-date-value=${dateFieldType ?? 'none'}
        placeholder=${dateFieldType === 'date'
          ? this.labels.dateValuePlaceholder
          : dateFieldType === 'datetime'
            ? this.labels.dateTimeValuePlaceholder
            : ''}
        .value=${draft.value}
        ?disabled=${this.isFieldsLoading}
        ?invalid=${validation._tag === 'Invalid'}
        @input=${(event: Event) => this.changeWhereLeafValue(event, isNew ? draft : undefined)}
      ></vscode-textfield
      >${relativeDateLiteral
        ? html`<vscode-textfield
            aria-label="Relative date amount"
            inputmode="numeric"
            .value=${relativeDateAmount}
            ?disabled=${this.isFieldsLoading}
            @input=${(event: Event) =>
              this.changeWhereRelativeDateAmount(event, relativeDateLiteral, isNew ? draft : undefined)}
          ></vscode-textfield>`
        : ''}
      ><vscode-button
        type="button"
        ?disabled=${validation._tag !== 'Valid'}
        secondary
        aria-label="Accept filter"
        data-tooltip=${this.labels.saveFilter}
        @click=${() => this.saveWhereLeaf(query, isNew)}
        >✓</vscode-button
      ><vscode-button
        type="button"
        secondary
        aria-label=${isNew ? 'Cancel new filter' : 'Cancel filter edit'}
        data-tooltip=${this.labels.cancel}
        @click=${isNew ? this.cancelAddingWhere : this.cancelEditingWhereLeaf}
        >×</vscode-button
      >${validationMessage
        ? html`<span class="structured-query-where-validation" role="alert">${validationMessage}</span>`
        : ''}</span
    >`;
  }

  private whereOperatorOptionsFor(query: SoqlStructuredQuery, fieldName: string) {
    const field = this.fieldsFor(query).find(candidate => candidate.name === fieldName);
    if (!field) return whereOperatorOptions;
    const type =
      Object.values(SObjectFieldType).find(fieldType => String(fieldType) === field.type.toLowerCase()) ??
      SObjectFieldType.AnyType;
    return whereOperatorOptions.filter(
      option =>
        getOperatorValidator({
          nillable: field.nillable,
          picklistValues: field.picklistValues.map(item => `'${item.value}'`),
          type
        }).validate(option.value).isValid
    );
  }

  private dateFieldType(query: SoqlStructuredQuery, fieldName: string): 'date' | 'datetime' | undefined {
    const type = this.fieldsFor(query)
      .find(field => field.name === fieldName)
      ?.type.toLowerCase();
    return type === 'date' || type === 'datetime' ? type : undefined;
  }

  private relativeDateLiteralFor(value: string): (typeof parameterizedRelativeDatePrefixes)[number] | undefined {
    return parameterizedRelativeDatePrefixes.find(prefix => value.toUpperCase().startsWith(prefix));
  }

  private isEditingWhereLeaf(queryAddress: SoqlScopeAddress, path: WhereLeafPath): WhereLeafDraft | undefined {
    const draft = this.editingWhereLeaf;
    return draft && this.addressesEqual(draft.queryAddress, queryAddress) && this.wherePathsEqual(draft.path, path)
      ? draft
      : undefined;
  }

  private readonly startEditingWhereLeaf = (
    query: SoqlStructuredQuery,
    condition: SoqlWhereLeaf,
    path: WhereLeafPath
  ): void => {
    this.editingWhereLeaf = {
      fieldName: condition.field.fieldName,
      operator: operatorForCondition(condition),
      path,
      queryAddress: query.address,
      value: displayWhereValue(condition)
    };
  };

  private readonly changeWhereLeafField = (event: Event, initial?: WhereLeafDraft): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    const query = this.queryAtAddress(this.query, initial?.queryAddress ?? this.editingWhereLeaf?.queryAddress ?? []);
    const operatorOptions = query ? this.whereOperatorOptionsFor(query, target.value) : whereOperatorOptions;
    const current = initial ?? this.editingWhereLeaf;
    this.updateWhereLeaf(
      {
        fieldName: target.value,
        ...(current && !operatorOptions.some(option => option.value === current.operator)
          ? { operator: 'EQ' as const }
          : {})
      },
      initial
    );
  };

  private readonly changeWhereLeafOperator = (event: Event, initial?: WhereLeafDraft): void => {
    const target = event.currentTarget;
    if (
      !(target instanceof HTMLElement) ||
      !('value' in target) ||
      typeof target.value !== 'string' ||
      !isWhereOperatorValue(target.value)
    )
      return;
    this.updateWhereLeaf({ operator: target.value }, initial);
  };

  private readonly changeWhereLeafValue = (event: Event, initial?: WhereLeafDraft): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    this.updateWhereLeaf({ value: target.value }, initial);
  };

  private readonly changeWhereRelativeDateLiteral = (event: Event, initial?: WhereLeafDraft): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    this.updateWhereLeaf({ value: target.value.endsWith(':') ? `${target.value}1` : target.value }, initial);
  };

  private readonly changeWhereRelativeDateAmount = (
    event: Event,
    prefix: `${string}:`,
    initial?: WhereLeafDraft
  ): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    this.updateWhereLeaf({ value: `${prefix}${target.value}` }, initial);
  };

  private updateWhereLeaf(update: Partial<WhereLeafDraft>, initial?: WhereLeafDraft): void {
    const draft = this.editingWhereLeaf ?? initial;
    if (!draft) return;
    const next = { ...draft, ...update };
    if (initial) this.newWhereLeaf = next;
    else this.editingWhereLeaf = next;
  }

  private readonly saveWhereLeaf = (query: SoqlStructuredQuery, isNew: boolean): void => {
    const current = isNew ? this.newWhereLeaf : this.editingWhereLeaf;
    if (!current) return;
    const validation = validateWhereCondition(
      this.fieldsFor(query),
      current.fieldName,
      current.operator,
      current.value
    );
    if (validation._tag !== 'Valid') return;
    const replacement = validation.condition.compareValue
      ? { ...validation.condition, kind: 'fieldCompare' as const }
      : {
          ...validation.condition,
          kind:
            current.operator === 'INCLUDES' || current.operator === 'EXCLUDES'
              ? ('includes' as const)
              : ('inList' as const)
        };
    if (query.where?.kind === 'unsupported') return;
    const pendingAppend = this.appendingWhereCondition;
    const root =
      pendingAppend && this.addressesEqual(pendingAppend.address, query.address)
        ? { kind: 'andOr' as const, andOr: 'AND' as const, left: pendingAppend.root, right: replacement }
        : query.where
          ? this.replaceWhereLeaf(query.where, current.path, replacement)
          : replacement;
    if (!root) return;
    this.addingWhereAddress = undefined;
    this.editingWhereLeaf = undefined;
    this.newWhereLeaf = undefined;
    this.appendingWhereCondition = undefined;
    this.whereCompositionDraft = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        root,
        ...(current.queryAddress.length > 0 ? { scopeAddress: current.queryAddress } : {})
      })
    );
  };

  private replaceWhereLeaf(
    node: SoqlWhereNode,
    path: WhereLeafPath,
    replacement: SoqlWhereLeaf
  ): SoqlWhereNode | undefined {
    const [segment, ...remaining] = path;
    if (segment === undefined)
      return node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList'
        ? replacement
        : undefined;
    if (node.kind === 'andOr' && (segment === 'left' || segment === 'right')) {
      const child = this.replaceWhereLeaf(node[segment], remaining, replacement);
      return child ? { ...node, [segment]: child } : undefined;
    }
    if ((node.kind === 'nested' || node.kind === 'not') && segment === 'condition') {
      const condition = this.replaceWhereLeaf(node.condition, remaining, replacement);
      return condition ? { ...node, condition } : undefined;
    }
    return undefined;
  }

  private removeWhereLeaf(query: SoqlStructuredQuery, path: WhereLeafPath): void {
    if (!query.where || query.where.kind === 'unsupported') return;
    const root = this.removeWhereNode(query.where, path);
    if (root) {
      this.whereCompositionDraft = undefined;
      this.dispatchEvent(
        new SoqlBuilderActionEvent({
          _tag: 'WhereRootChanged',
          root,
          ...(query.address.length > 0 ? { scopeAddress: query.address } : {})
        })
      );
      return;
    }
    this.removeWhere(query.address);
  }

  private removeWhereNode(node: SoqlWhereNode, path: WhereLeafPath): SoqlWhereNode | undefined {
    const [segment, ...remaining] = path;
    if (segment === undefined) return undefined;
    if (node.kind === 'andOr' && (segment === 'left' || segment === 'right')) {
      const child = this.removeWhereNode(node[segment], remaining);
      if (child) return { ...node, [segment]: child };
      return segment === 'left' ? node.right : node.left;
    }
    if ((node.kind === 'nested' || node.kind === 'not') && segment === 'condition') {
      const condition = this.removeWhereNode(node.condition, remaining);
      return condition ? { ...node, condition } : undefined;
    }
    return node;
  }

  private queryAtAddress(query: SoqlStructuredQuery, address: SoqlScopeAddress): SoqlStructuredQuery | undefined {
    if (this.addressesEqual(query.address, address)) return query;
    return query.fields
      .flatMap(field => (field.kind === 'subquery' ? [field.query] : []))
      .map(child => this.queryAtAddress(child, address))
      .find((child): child is SoqlStructuredQuery => child !== undefined);
  }

  private readonly wherePathsEqual = (left: WhereLeafPath, right: WhereLeafPath): boolean =>
    left.length === right.length && left.every((segment, index) => segment === right[index]);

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
      ${this.renderOrderByField('', field => this.addOrderBy(query, field), undefined, this.fieldsFor(query))}
      <vscode-button
        type="button"
        secondary
        aria-label="Cancel new sort field"
        class="structured-query-action"
        data-tooltip="Cancel new sort field"
        @click=${this.cancelAddingOrderBy}
        >×</vscode-button
      >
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

  private clauseKey(address: SoqlScopeAddress, clause: CollapsibleClause): string {
    return JSON.stringify({ address, clause });
  }

  private isClauseCollapsed(address: SoqlScopeAddress, clause: CollapsibleClause): boolean {
    return this.collapsedClauseKeys.includes(this.clauseKey(address, clause));
  }

  private readonly collapseClause = (address: SoqlScopeAddress, clause: CollapsibleClause): void => {
    const key = this.clauseKey(address, clause);
    if (clause === 'select' && this.addressesEqual(address, this.editingFieldsAddress))
      this.editingFieldsAddress = undefined;
    this.collapsedClauseKeys = [...this.collapsedClauseKeys, key];
  };

  private readonly expandClause = (address: SoqlScopeAddress, clause: CollapsibleClause): void => {
    const key = this.clauseKey(address, clause);
    this.collapsedClauseKeys = this.collapsedClauseKeys.filter(current => current !== key);
  };

  private orderBySummary(query: SoqlStructuredQuery): string {
    const [first] = query.orderBy;
    if (!first) return this.labels.orderBy;
    const direction = first.order ?? 'ASC';
    const remaining = query.orderBy.length - 1;
    return `${this.labels.orderBy}: ${first.field} ${direction}${remaining > 0 ? ` +${remaining}` : ''}`;
  }

  private whereSummary(where: SoqlStructuredWhere): string {
    if (where.kind === 'unsupported') return this.labels.where;
    const count = this.indexWhereLeaves(where).length;
    return `${this.labels.where}: ${count} condition${count === 1 ? '' : 's'}`;
  }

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
    this.expandClause(query.address, 'where');
    this.addingWhereAddress = query.address;
    this.newWhereLeaf = this.blankWhereLeafDraft(query.address);
    this.expandedQueryActionsAddress = undefined;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<OpenableSearchSelect>('[data-where-field-picker="new"]')?.open()
    );
  };

  private readonly cancelAddingWhere = (): void => {
    this.addingWhereAddress = undefined;
    this.newWhereLeaf = undefined;
    this.appendingWhereCondition = undefined;
  };

  private readonly startAppendingWhereCondition = (query: SoqlStructuredQuery, root: SoqlStructuredWhere): void => {
    if (root.kind === 'unsupported') return;
    this.appendingWhereCondition = { address: query.address, root };
    this.newWhereLeaf = this.blankWhereLeafDraft(query.address);
  };

  private readonly isAppendingWhereCondition = (address: SoqlScopeAddress): boolean =>
    this.appendingWhereCondition !== undefined && this.addressesEqual(this.appendingWhereCondition.address, address);

  private readonly cancelEditingWhereLeaf = (): void => {
    this.editingWhereLeaf = undefined;
  };

  private readonly removeWhere = (scopeAddress: SoqlScopeAddress): void => {
    this.expandClause(scopeAddress, 'where');
    this.addingWhereAddress = undefined;
    this.editingWhereLeaf = undefined;
    this.newWhereLeaf = undefined;
    this.appendingWhereCondition = undefined;
    this.whereCompositionDraft = undefined;
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'WhereRemoved', scopeAddress }));
  };

  private blankWhereLeafDraft(queryAddress: SoqlScopeAddress): WhereLeafDraft {
    return { fieldName: '', operator: 'EQ', path: [], queryAddress, value: '' };
  }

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
    return (
      query.fields.length > 0 || query.orderBy.length > 0 || query.where !== undefined || query.limit !== undefined
    );
  }

  private readonly cancelAddingOrderBy = (): void => {
    this.addingOrderByAddress = undefined;
  };

  private readonly addOrderBy = (query: SoqlStructuredQuery, field: string): void => {
    this.expandClause(query.address, 'orderBy');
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
    this.expandClause(query.address, 'orderBy');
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
