/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getOperatorValidator, SObjectFieldType, type UiOperatorValue } from '@salesforce/soql-model';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import '@vscode-elements/elements/dist/vscode-single-select/index.js';
import '@vscode-elements/elements/dist/vscode-textfield/index.js';
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';
import {
  soqlLimitFromInput,
  type SoqlBuilderState,
  type SoqlScopeAddress,
  type SoqlStructuredQuery,
  type SoqlStructuredWhere,
  type SoqlWhereLeaf,
  type SoqlWhereNode
} from '../domain.js';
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
  readonly target?: 'field' | 'operator' | 'value';
  readonly value: string;
};
type PendingWhereCondition = {
  readonly address: SoqlScopeAddress;
  readonly root: SoqlWhereNode;
};
type OrderByEditor = { readonly address: SoqlScopeAddress; readonly field: string };

type IndexedWhereLeaf = { readonly condition: SoqlWhereLeaf; readonly path: WhereLeafPath };
type WhereCompositionDraft = {
  readonly address: SoqlScopeAddress;
  readonly editing?: boolean;
  readonly value: string;
};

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

const icon = (path: string) =>
  html`<svg
    aria-hidden="true"
    class="structured-query-icon"
    fill="currentColor"
    height="52"
    viewBox="0 0 520 520"
    width="52"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d=${path}></path>
  </svg>`;

const addIcon = icon(
  'M300 290h165c8 0 15-7 15-15v-30c0-8-7-15-15-15H300c-6 0-10-4-10-10V55c0-8-7-15-15-15h-30c-8 0-15 7-15 15v165c0 6-4 10-10 10H55c-8 0-15 7-15 15v30c0 8 7 15 15 15h165c6 0 10 4 10 10v165c0 8 7 15 15 15h30c8 0 15-7 15-15V300c0-6 4-10 10-10'
);
const checkIcon = icon(
  'M191 425 26 259c-6-6-6-16 0-22l22-22c6-6 16-6 22 0l124 125a10 10 0 0 0 15 0L452 95c6-6 16-6 22 0l22 22c6 6 6 16 0 22L213 425c-6 7-16 7-22 0'
);
const closeIcon = icon(
  'm310 254 130-131c6-6 6-15 0-21l-20-21c-6-6-15-6-21 0L268 212a10 10 0 0 1-14 0L123 80c-6-6-15-6-21 0l-21 21c-6 6-6 15 0 21l131 131c4 4 4 10 0 14L80 399c-6 6-6 15 0 21l21 21c6 6 15 6 21 0l131-131a10 10 0 0 1 14 0l131 131c6 6 15 6 21 0l21-21c6-6 6-15 0-21L310 268a10 10 0 0 1 0-14'
);
const editIcon = icon(
  'm488 74-42-42a39 39 0 0 0-56 0l-33 33c-4 4-4 10 0 14l85 85c4 4 10 4 14 0l33-33c15-16 15-41-1-57m-159 33c-4-4-10-4-14 0L54 368 21 481c-3 11 7 22 18 19l114-32h-1l261-261c4-4 4-10 0-14z'
);
const moreIcon = icon(
  'M80 200c33 0 60 27 60 60s-27 60-60 60-60-27-60-60 27-60 60-60m180 0c33 0 60 27 60 60s-27 60-60 60-60-27-60-60 27-60 60-60m180 0c33 0 60 27 60 60s-27 60-60 60-60-27-60-60 27-60 60-60'
);
const refreshIcon = icon(
  'M465 40h-30c-8 0-15 7-15 15v70c0 9-5 13-12 7l-10-10a210 210 0 1 0-12 309c7-6 7-16 1-22l-21-21c-5-5-14-6-20-1a152 152 0 0 1-172 14 152 152 0 0 1 77-281 150 150 0 0 1 118 58c3 8-4 12-13 12h-70c-8 0-15 7-15 15v31c0 8 6 14 14 14h183c7 0 13-6 13-13V55c-1-8-8-15-16-15'
);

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
  @property({ type: Boolean }) public accessor canStartEmptyQuery = false;

  @state() private accessor addingOrderByAddress: SoqlScopeAddress | undefined;
  @state() private accessor addingSubqueryAddress: SoqlScopeAddress | undefined;
  @state() private accessor expandedQueryActionsAddress: SoqlScopeAddress | undefined;
  @state() private accessor confirmingSubqueryRemovalAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingOrderByField: OrderByEditor | undefined;
  @state() private accessor editingNullOrdering: OrderByEditor | undefined;
  @state() private accessor editingFieldsAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingFromAddress: SoqlScopeAddress | undefined;
  @state() private accessor editingLimitAddress: SoqlScopeAddress | undefined;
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
    const fields = query.fields.filter(field => field.kind === 'field');
    const subqueries = query.fields.filter(
      (field): field is Extract<(typeof query.fields)[number], { readonly kind: 'subquery' }> =>
        field.kind === 'subquery'
    );
    return html`<div class="structured-query-node structured-query-depth-${this.subqueryDepth(query.address)}">
      <div class="structured-query-select-header">
        <button
          class="structured-query-line structured-query-select structured-query-action structured-query-clause-label"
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
          ? html`<span class="structured-query-clause-content"
              ><span class="structured-query-collapsed-marker" aria-label="Collapsed">…</span>
              <span class="structured-query-collapsed-summary">${this.selectSummary(query)}</span></span
            >`
          : html`<div class="structured-query-select-items structured-query-clause-content">
                ${repeat(
                  fields,
                  field => field.name,
                  (field, index) =>
                    html`<button
                        class="structured-query-line structured-query-field"
                        aria-current=${this.addressesEqual(field.address, this.focusedAddress) ? 'true' : nothing}
                        aria-label="Edit SELECT field ${field.name}"
                        data-tooltip="Edit SELECT fields"
                        type="button"
                        @click=${() => this.startEditingFields(query.address)}
                      >
                        <span>${field.name}</span></button
                      >${index < fields.length - 1
                        ? html`<span class="structured-query-select-separator" aria-hidden="true">,</span>`
                        : ''}`
                )}
                ${isNotUndefined(query.from) && !this.addressesEqual(query.address, this.editingFieldsAddress)
                  ? html`<span class="structured-query-select-actions"
                      ><vscode-button
                        type="button"
                        secondary
                        aria-label="Add or remove fields"
                        class="structured-query-action"
                        data-tooltip="Add or remove fields"
                        ?disabled=${this.isFieldsLoading}
                        @click=${() => this.startEditingFields(query.address)}
                        >${editIcon}</vscode-button
                      ></span
                    >`
                  : ''}
              </div>
              ${this.addressesEqual(query.address, this.editingFieldsAddress)
                ? html`<span class="structured-query-foreground structured-query-select-foreground"
                    >${this.renderFieldsPicker(query)}</span
                  >`
                : ''}`}
      </div>
      ${isSelectCollapsed
        ? ''
        : html`<div class="structured-query-subqueries">
            ${repeat(
              subqueries,
              subquery => JSON.stringify(subquery.query.address),
              subquery => this.renderQuery(subquery.query)
            )}
          </div>`}
      ${query.from && !isSelectCollapsed
        ? html`<div class="structured-query-clause-row">
            <span class="structured-query-line structured-query-from structured-query-clause-label">
              <span class="structured-query-keyword">${this.labels.from}</span>
            </span>
            <button
              class="structured-query-line structured-query-from structured-query-clause-content"
              aria-current=${this.addressesEqual([...query.address, { clause: 'from' }], this.focusedAddress)
                ? 'true'
                : nothing}
              aria-label="Select from ${query.from}"
              type="button"
              @click=${() => this.startEditingFrom(query.address)}
            >
              <span>${query.from}</span>
            </button>
            ${this.addressesEqual(query.address, this.pendingFromChange?.address)
              ? html`<span class="structured-query-foreground structured-query-from-foreground"
                  >${this.renderFromChangeConfirmation(query)}</span
                >`
              : this.addressesEqual(query.address, this.editingFromAddress)
                ? html`<span class="structured-query-foreground structured-query-from-foreground"
                    >${this.renderFromPicker(query)}</span
                  >`
                : ''}
            ${this.renderQueryActions(query)} ${this.renderSubqueryRemoval(query)}
          </div>`
        : query.address.length === 0 && this.canStartEmptyQuery
          ? html`<div class="structured-query-clause-row structured-query-empty-from-row">
              <span class="structured-query-line structured-query-from structured-query-clause-label">
                <span class="structured-query-keyword">${this.labels.from}</span>
              </span>
              ${this.renderFromPicker(query)}
            </div>`
          : ''}
      ${query.where && this.isClauseCollapsed(query.address, 'where')
        ? this.renderCollapsedClause(query, 'where')
        : query.where
          ? this.renderWhere(query, query.where)
          : this.addressesEqual(query.address, this.addingWhereAddress)
            ? this.renderWhereDraft(query)
            : ''}
      ${this.renderOrderByClause(query)}
      ${isNotUndefined(query.limit) || this.addressesEqual(query.address, this.editingLimitAddress)
        ? html`<div class="structured-query-clause-row structured-query-limit-container">
            <span class="structured-query-line structured-query-limit structured-query-clause-label">
              <span class="structured-query-keyword">${this.labels.limit}</span>
            </span>
            <button
              class="structured-query-line structured-query-limit structured-query-clause-content"
              aria-current=${this.addressesEqual([...query.address, { clause: 'limit' }], this.focusedAddress)
                ? 'true'
                : nothing}
              aria-label="Edit limit ${query.limit}"
              data-tooltip="Edit LIMIT"
              type="button"
              @click=${() => this.startEditingLimit(query.address)}
            >
              <span>${query.limit ?? ''}</span></button
            >${this.addressesEqual(query.address, this.editingLimitAddress)
              ? html`<span class="structured-query-foreground structured-query-limit-foreground"
                  >${this.renderLimitEditor(query)}</span
                >`
              : ''}
          </div>`
        : ''}
      ${query.address.length > 0 && !query.from ? this.renderSubqueryRemoval(query) : ''}
    </div>`;
  }

  private renderLimitEditor(query: SoqlStructuredQuery): TemplateResult {
    return html`<span class="structured-query-line structured-query-limit scope-green">
      <span class="structured-query-keyword">${this.labels.limit}</span
      ><vscode-textfield
        aria-label=${this.labels.limit}
        type="number"
        min="0"
        step="1"
        .value=${String(query.limit ?? '')}
        @change=${(event: Event) => this.changeLimit(query, event)}
        @keydown=${this.stopEditingLimitOnEscape}
      ></vscode-textfield>
    </span>`;
  }

  private renderSubqueryRemoval(query: SoqlStructuredQuery): TemplateResult | '' {
    if (query.address.length === 0) return '';
    return this.addressesEqual(query.address, this.confirmingSubqueryRemovalAddress)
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
          >${closeIcon}</vscode-button
        >`;
  }

  private readonly addressesEqual = (left: SoqlScopeAddress, right: SoqlScopeAddress | undefined): boolean =>
    left.length === right?.length &&
    left.every((segment, index) => JSON.stringify(segment) === JSON.stringify(right?.[index]));

  private renderOrderByClause(query: SoqlStructuredQuery): TemplateResult | '' {
    if (query.orderBy.length > 0 && this.isClauseCollapsed(query.address, 'orderBy'))
      return this.renderCollapsedClause(query, 'orderBy');
    if (query.orderBy.length === 0 && !this.addressesEqual(query.address, this.addingOrderByAddress)) return '';
    return html`<div class="structured-query-order-by-group">
      <button
        class="structured-query-line structured-query-order-by structured-query-action structured-query-clause-label"
        aria-label="Collapse order by"
        data-tooltip="Collapse ORDER BY"
        type="button"
        @click=${() => this.collapseClause(query.address, 'orderBy')}
      >
        <span class="structured-query-keyword">${this.labels.orderBy}</span>
      </button>
      <div class="structured-query-order-by-expressions structured-query-clause-content">
        ${repeat(
          query.orderBy,
          expression => expression.field,
          expression => this.renderOrderByExpression(query, expression)
        )}
        ${this.addressesEqual(query.address, this.addingOrderByAddress) ? this.renderOrderByDraft(query) : ''}
        ${query.orderBy.length > 0
          ? html`<span class="structured-query-order-append-action">
              <vscode-button
                type="button"
                secondary
                aria-label="Append sort field"
                class="structured-query-action"
                title="Add a sort field"
                ?disabled=${this.isFieldsLoading}
                @click=${() => this.startAddingOrderBy(query.address)}
                >${addIcon}</vscode-button
              >
            </span>`
          : ''}
      </div>
      ${query.orderBy.length > 0
        ? html`<span class="structured-query-clause-actions">
            <vscode-button
              type="button"
              secondary
              aria-label="Remove order by"
              class="structured-query-action"
              data-tooltip="Remove ORDER BY"
              ?disabled=${this.isFieldsLoading}
              @click=${(event: Event) => this.removeOrderByClause(query, event)}
              >${closeIcon}</vscode-button
            >
          </span>`
        : ''}
      ${this.renderOrderByForeground(query)}
    </div>`;
  }

  private renderOrderByExpression(
    query: SoqlStructuredQuery,
    expression: SoqlBuilderState['query']['orderBy'][number]
  ): TemplateResult {
    return html`<span class="structured-query-order-controls">
      <button
        type="button"
        aria-label="Change sort field ${expression.field}"
        class="structured-query-order-token"
        data-tooltip="Change sort field ${expression.field}"
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.startEditingOrderByField(query.address, expression.field)}
      >
        ${expression.field}
      </button>
      <button
        type="button"
        aria-label="Toggle ${expression.field} sort direction; current ${expression.order ?? 'ASC'}"
        class="structured-query-order-token"
        data-tooltip=${expression.order === 'DESC'
          ? `Sort ${expression.field} ascending`
          : `Sort ${expression.field} descending`}
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.toggleOrderByDirection(query, expression)}
      >
        ${expression.order ?? 'ASC'}
      </button>
      <button
        type="button"
        aria-label="Change null ordering for ${expression.field}; current ${expression.nulls ?? 'none'}"
        class="structured-query-order-token"
        data-tooltip="Change null ordering for ${expression.field}"
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.startEditingNullOrdering(query.address, expression.field)}
      >
        ${expression.nulls ?? 'NULLS'}
      </button>
      <button
        type="button"
        aria-label="${this.orderByLabels.removeSortField} ${expression.field}"
        class="structured-query-inline-remove"
        title="Remove ${expression.field} from ORDER BY"
        ?disabled=${this.isFieldsLoading}
        @click=${() => this.removeOrderBy(query, expression.field)}
      >
        ${closeIcon}
      </button>
    </span>`;
  }

  private renderOrderByForeground(query: SoqlStructuredQuery): TemplateResult | '' {
    const editingField = this.addressesEqual(query.address, this.editingOrderByField?.address)
      ? query.orderBy.find(expression => expression.field === this.editingOrderByField?.field)
      : undefined;
    if (editingField)
      return html`<span class="structured-query-foreground structured-query-order-foreground"
        >${this.renderOrderByField(
          editingField.field,
          field => {
            this.editingOrderByField = undefined;
            this.replaceOrderBy(query, editingField.field, { ...editingField, field });
          },
          this.stopEditingOrderByField,
          this.fieldsFor(query),
          { address: query.address, field: editingField.field }
        )}</span
      >`;
    const editingNulls = this.addressesEqual(query.address, this.editingNullOrdering?.address)
      ? query.orderBy.find(expression => expression.field === this.editingNullOrdering?.field)
      : undefined;
    return editingNulls
      ? html`<span class="structured-query-foreground structured-query-order-foreground"
          >${this.renderNullOrderingPicker(query, editingNulls)}</span
        >`
      : '';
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
    return html`<div class="structured-query-where-group">
      <button
        class="structured-query-line structured-query-where structured-query-action structured-query-clause-label"
        aria-label="Collapse WHERE"
        data-tooltip="Collapse WHERE"
        type="button"
        @click=${() => this.collapseClause(query.address, 'where')}
      >
        <span class="structured-query-keyword">${this.labels.where}</span>
      </button>
      <div class="structured-query-where-expression structured-query-clause-content">
        ${where.kind === 'unsupported'
          ? html`<span class="structured-query-where-unsupported">${where.source}</span>`
          : this.renderWhereExpression(query, where)}
      </div>
      ${where.kind === 'unsupported' ? '' : this.renderWhereActions(query, where)}
      ${where.kind === 'unsupported' ? '' : this.renderWhereForeground(query)}
      ${where.kind === 'unsupported' || !this.isEditingWhereComposition(query.address)
        ? ''
        : html`<span class="structured-query-foreground structured-query-where-composition-foreground"
            >${this.renderWhereCompositionEditor(query, where)}</span
          >`}
    </div>`;
  }

  private renderWhereExpression(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    const hasPendingComposition = this.hasPendingWhereComposition(query, where);
    const editingDisabled = hasPendingComposition || this.isAppendingWhereCondition(query.address);
    return html`<span class="structured-query-where-source" aria-disabled=${editingDisabled ? 'true' : 'false'}>
      ${this.renderWhereNode(query, where, [], editingDisabled)}
      ${this.isAppendingWhereCondition(query.address) ? '' : this.renderWhereAppendAction(query, where)}
    </span>`;
  }

  private renderWhereActions(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    return html`<span class="structured-query-clause-actions">
      <vscode-button
        type="button"
        secondary
        aria-label="Edit WHERE expression"
        class="structured-query-action"
        data-tooltip="Edit AND, OR, NOT, and parentheses"
        ?disabled=${this.isAppendingWhereCondition(query.address)}
        @click=${() => this.startEditingWhereComposition(query, where)}
        >${editIcon}</vscode-button
      ><vscode-button
        type="button"
        secondary
        aria-label="Remove entire WHERE clause"
        class="structured-query-action"
        data-tooltip="Remove entire WHERE clause"
        ?disabled=${this.isAppendingWhereCondition(query.address)}
        @click=${() => this.removeWhere(query.address)}
        >${closeIcon}</vscode-button
      >
    </span>`;
  }

  private renderWhereAppendAction(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    const hasPendingComposition = this.hasPendingWhereComposition(query, where);
    return html`<span class="structured-query-where-append-action">
      <vscode-button
        type="button"
        secondary
        aria-label="Add another WHERE condition"
        class="structured-query-action"
        data-tooltip="Add another WHERE condition"
        ?disabled=${hasPendingComposition || this.isAppendingWhereCondition(query.address)}
        @click=${() => this.startAppendingWhereCondition(query, where)}
        >${addIcon}</vscode-button
      >
    </span>`;
  }

  private renderWhereForeground(query: SoqlStructuredQuery): TemplateResult | '' {
    if (this.isAppendingWhereCondition(query.address))
      return html`<span class="structured-query-foreground structured-query-where-foreground"
        >${this.renderAppendedWhereDraft(query)}</span
      >`;
    const editing = this.editingWhereLeaf;
    return editing && this.addressesEqual(editing.queryAddress, query.address)
      ? html`<span class="structured-query-foreground structured-query-where-foreground"
          >${this.renderWhereLeafEditor(query, editing)}</span
        >`
      : '';
  }

  private renderWhereNode(
    query: SoqlStructuredQuery,
    node: SoqlWhereNode,
    path: WhereLeafPath,
    disabled: boolean
  ): TemplateResult {
    if (node.kind === 'andOr')
      return html`${this.renderWhereNode(query, node.left, [...path, 'left'], disabled)}
        <span class="structured-query-where-connector">${node.andOr}</span>
        ${this.renderWhereNode(query, node.right, [...path, 'right'], disabled)}`;
    if (node.kind === 'not')
      return html`<span class="structured-query-where-connector">NOT</span> ${this.renderWhereNode(
          query,
          node.condition,
          [...path, 'condition'],
          disabled
        )}`;
    if (node.kind === 'nested')
      return html`<span class="structured-query-parenthesis">(</span>${this.renderWhereNode(
          query,
          node.condition,
          [...path, 'condition'],
          disabled
        )}<span class="structured-query-parenthesis">)</span>`;
    if (node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList')
      return this.renderWhereLeaf(query, node, path, disabled);
    return html``;
  }

  private renderCollapsedClause(query: SoqlStructuredQuery, clause: CollapsibleClause): TemplateResult {
    const summary = clause === 'orderBy' ? this.orderBySummary(query) : this.whereSummary(query.where!);
    const label = clause === 'orderBy' ? this.labels.orderBy : this.labels.where;
    const action = clause === 'orderBy' ? 'Expand order by' : 'Expand WHERE';
    return html`<div class="structured-query-clause-row structured-query-collapsed-clause">
      <button
        class="structured-query-line structured-query-collapsed-clause-label structured-query-action structured-query-clause-label"
        type="button"
        aria-label=${action}
        data-tooltip=${action}
        @click=${() => this.expandClause(query.address, clause)}
      >
        <span class="structured-query-keyword">${label}</span>
      </button>
      <span class="structured-query-clause-content"
        ><span class="structured-query-collapsed-marker" aria-label="Collapsed">…</span>
        <span class="structured-query-collapsed-summary">${summary}</span></span
      >
    </div>`;
  }

  private renderWhereCompositionEditor(query: SoqlStructuredQuery, where: SoqlWhereNode): TemplateResult {
    const draft = this.whereCompositionDraftFor(query, where);
    const parse = this.parseWhereComposition(
      draft.value,
      this.indexWhereLeaves(where).map(entry => entry.condition)
    );
    const hasPendingComposition = this.hasPendingWhereComposition(query, where);
    const isEditing = this.isEditingWhereComposition(query.address);
    if (!isEditing) return html``;
    return html`<div class="structured-query-where-composition">
      <label>
        <span>Compose WHERE expression</span>
        <vscode-textfield
          aria-label="Compose numbered WHERE conditions"
          .value=${draft.value}
          ?invalid=${parse._tag === 'Invalid'}
          @input=${this.changeWhereComposition}
        ></vscode-textfield>
      </label>
      <vscode-button
        type="button"
        secondary
        class="structured-query-action"
        aria-label="Apply WHERE composition"
        data-tooltip="Apply the AND, OR, NOT, and parentheses expression"
        ?disabled=${parse._tag !== 'Valid' || !hasPendingComposition}
        @click=${() => this.applyWhereComposition(query, parse)}
        >${checkIcon}</vscode-button
      >
      <vscode-button
        type="button"
        secondary
        class="structured-query-action"
        aria-label="Reset WHERE composition"
        data-tooltip="Reset to the current WHERE expression"
        ?disabled=${!hasPendingComposition}
        @click=${() => this.resetWhereComposition(query, where)}
        >${refreshIcon}</vscode-button
      >
      <vscode-button
        type="button"
        secondary
        class="structured-query-action"
        aria-label="Cancel WHERE composition"
        data-tooltip=${this.labels.cancel}
        @click=${this.cancelEditingWhereComposition}
        >${closeIcon}</vscode-button
      >
      ${parse._tag === 'Invalid'
        ? html`<span class="structured-query-where-validation" role="alert">${parse.message}</span>`
        : hasPendingComposition
          ? html`<span class="structured-query-where-validation" role="status"
              >Apply or reset the composition before editing WHERE conditions.</span
            >`
          : ''}
    </div>`;
  }

  private renderWhereDraft(query: SoqlStructuredQuery): TemplateResult {
    const draft = this.newWhereLeaf ?? this.blankWhereLeafDraft(query.address);
    return html`<div class="structured-query-where-group">
      <div class="structured-query-line structured-query-where structured-query-clause-label">
        <span class="structured-query-keyword">${this.labels.where}</span>
      </div>
      <div class="structured-query-where-expression structured-query-clause-content">
        ${this.renderWhereLeafEditor(query, draft, true)}
      </div>
    </div>`;
  }

  private renderWhereLeaf(
    query: SoqlStructuredQuery,
    condition: SoqlWhereLeaf,
    path: WhereLeafPath,
    disabled = false
  ): TemplateResult {
    return html`<span class="structured-query-where-leaf"
      ><button
        class="structured-query-where-token"
        aria-label="Edit WHERE field ${condition.field.fieldName}"
        data-tooltip="Edit WHERE field"
        ?disabled=${disabled}
        type="button"
        @click=${() => this.startEditingWhereLeaf(query, condition, path, 'field')}
      >
        ${condition.field.fieldName}</button
      ><button
        class="structured-query-where-token"
        aria-label="Edit WHERE operator ${condition.operator}"
        data-tooltip="Edit WHERE operator"
        ?disabled=${disabled}
        type="button"
        @click=${() => this.startEditingWhereLeaf(query, condition, path, 'operator')}
      >
        ${condition.operator}</button
      ><button
        class="structured-query-where-token"
        aria-label="Edit WHERE value ${displayWhereValue(condition)}"
        data-tooltip="Edit WHERE value"
        ?disabled=${disabled}
        type="button"
        @click=${() => this.startEditingWhereLeaf(query, condition, path, 'value')}
      >
        ${this.renderWhereSourceValue(condition)}</button
      ><button
        type="button"
        aria-label="Remove WHERE condition ${this.describeWhereNode(condition)}"
        class="structured-query-inline-remove"
        title="Remove WHERE condition ${this.describeWhereNode(condition)}"
        ?disabled=${disabled}
        @click=${() => this.removeWhereLeaf(query, path)}
      >
        ${closeIcon}
      </button></span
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

  private renderWhereSourceValue(condition: SoqlWhereLeaf): string {
    if (condition.values) return `(${condition.values.map(value => value.value).join(', ')})`;
    return condition.compareValue?.value ?? '';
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
      isNotUndefined(draft) &&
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
        left = right ? this.combineWhereNodes(left, right, 'AND') : undefined;
      }
      return left;
    };
    const parseOr = (): SoqlWhereNode | undefined => {
      let left = parseAnd();
      while (left && current() === 'OR') {
        consume();
        const right = parseAnd();
        left = right ? this.combineWhereNodes(left, right, 'OR') : undefined;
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
    this.whereCompositionDraft = { address: this.query.address, editing: true, value: target.value };
  };

  private readonly applyWhereComposition = (query: SoqlStructuredQuery, parse: WhereCompositionParse): void => {
    if (parse._tag !== 'Valid') return;
    this.whereCompositionDraft = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        root: parse.root,
        scopeAddress: query.address
      })
    );
  };

  private readonly resetWhereComposition = (query: SoqlStructuredQuery, where: SoqlWhereNode): void => {
    this.whereCompositionDraft = {
      address: query.address,
      editing: true,
      value: this.serializeWhereComposition(where)
    };
  };

  private readonly cancelEditingWhereComposition = (): void => {
    this.whereCompositionDraft = undefined;
  };

  private readonly startEditingWhereComposition = (query: SoqlStructuredQuery, where: SoqlWhereNode): void => {
    this.whereCompositionDraft = {
      address: query.address,
      value: this.serializeWhereComposition(where),
      editing: true
    };
  };

  private isEditingWhereComposition(address: SoqlScopeAddress): boolean {
    return (
      this.whereCompositionDraft?.editing === true && this.addressesEqual(this.whereCompositionDraft.address, address)
    );
  }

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
    const fieldEditor = html`<soql-search-select
      data-where-field-picker=${isNew ? 'new' : 'existing'}
      label=${this.labels.field}
      ?disabled=${this.isFieldsLoading}
      .value=${draft.fieldName}
      .options=${selectedFirstOptions(
        [draft.fieldName],
        this.fieldsFor(query).filter(field => field.filterable)
      ).map(field => ({ label: field.name, value: field.name }))}
      @change=${(event: Event) => this.changeWhereLeafField(event, isNew ? draft : undefined)}
    ></soql-search-select>`;
    const operatorEditor = html`<vscode-single-select
      aria-label=${this.labels.operator}
      .value=${draft.operator}
      ?disabled=${this.isFieldsLoading}
      @change=${(event: Event) => this.changeWhereLeafOperator(event, isNew ? draft : undefined)}
      >${operatorOptions.map(
        option => html`<vscode-option value=${option.value}>${option.displayValue}</vscode-option>`
      )}</vscode-single-select
    >`;
    const valueEditor = html`<span class="structured-query-where-value-editor"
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
        : ''}</span
    >`;
    return html`<span class="structured-query-where-leaf structured-query-where-leaf-editor"
      >${fieldEditor}${operatorEditor}${valueEditor}<vscode-button
        type="button"
        ?disabled=${validation._tag !== 'Valid'}
        secondary
        aria-label="Accept WHERE condition"
        data-tooltip=${this.labels.saveFilter}
        @click=${() => this.saveWhereLeaf(query, isNew)}
        >${checkIcon}</vscode-button
      ><vscode-button
        type="button"
        secondary
        aria-label=${isNew ? 'Cancel new WHERE condition' : 'Cancel WHERE edit'}
        data-tooltip=${this.labels.cancel}
        @click=${isNew ? this.cancelAddingWhere : this.cancelEditingWhereLeaf}
        >${closeIcon}</vscode-button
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

  private readonly startEditingWhereLeaf = (
    query: SoqlStructuredQuery,
    condition: SoqlWhereLeaf,
    path: WhereLeafPath,
    target: NonNullable<WhereLeafDraft['target']>
  ): void => {
    this.editingWhereLeaf = {
      fieldName: condition.field.fieldName,
      operator: operatorForCondition(condition),
      path,
      queryAddress: query.address,
      target,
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
        ? query.where
          ? this.combineWhereNodes(query.where, replacement, 'AND')
          : replacement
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
        scopeAddress: current.queryAddress
      })
    );
  };

  private replaceWhereLeaf(
    node: SoqlWhereNode,
    path: WhereLeafPath,
    replacement: SoqlWhereLeaf
  ): SoqlWhereNode | undefined {
    const [segment, ...remaining] = path;
    if (isUndefined(segment))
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
          scopeAddress: query.address
        })
      );
      return;
    }
    this.removeWhere(query.address);
  }

  private removeWhereNode(node: SoqlWhereNode, path: WhereLeafPath): SoqlWhereNode | undefined {
    const [segment, ...remaining] = path;
    if (isUndefined(segment)) return undefined;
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

  private combineWhereNodes(left: SoqlWhereNode, right: SoqlWhereNode, andOr: 'AND' | 'OR'): SoqlWhereNode {
    const nestMixed = (node: SoqlWhereNode): SoqlWhereNode =>
      node.kind === 'andOr' && node.andOr !== andOr ? { kind: 'nested', condition: node } : node;
    return { kind: 'andOr', andOr, left: nestMixed(left), right: nestMixed(right) };
  }

  private queryAtAddress(query: SoqlStructuredQuery, address: SoqlScopeAddress): SoqlStructuredQuery | undefined {
    if (this.addressesEqual(query.address, address)) return query;
    return query.fields
      .flatMap(field => (field.kind === 'subquery' ? [field.query] : []))
      .map(child => this.queryAtAddress(child, address))
      .find((child): child is SoqlStructuredQuery => isNotUndefined(child));
  }

  private renderQueryActions(query: SoqlStructuredQuery): TemplateResult | undefined {
    const relationships = this.childRelationshipsFor(query.from);
    const canAddSubquery =
      isNotUndefined(query.from) && relationships.length > 0 && this.subqueryDepth(query.address) < MAX_SUBQUERY_DEPTH;
    const canAddOrderBy = query.orderBy.length === 0 && !this.addressesEqual(query.address, this.addingOrderByAddress);
    const canAddFilter = !query.where;
    const canAddLimit = isUndefined(query.limit);
    if (!canAddSubquery && !canAddOrderBy && !canAddFilter && !canAddLimit) return undefined;
    if (!this.addressesEqual(query.address, this.expandedQueryActionsAddress))
      return html`<vscode-button
        class="structured-query-shadow-action structured-query-action"
        type="button"
        secondary
        aria-label="Show query actions"
        data-tooltip="Add a clause"
        @click=${() => this.expandQueryActions(query.address)}
        >${moreIcon}</vscode-button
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
              >${addIcon}</vscode-button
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
                  >${addIcon}</vscode-button
                >`}
          </div>`
        : ''}
      ${canAddFilter
        ? html`<div class="structured-query-shadow-clause structured-query-where-clause">
            <span>${this.labels.where}</span>
            <vscode-button
              class="structured-query-shadow-action structured-query-action"
              type="button"
              secondary
              aria-label="Add WHERE"
              data-tooltip="Add WHERE"
              @click=${() => this.addFilter(query)}
              >${addIcon}</vscode-button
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
              >${addIcon}</vscode-button
            >
          </div>`
        : ''}
    </div>`;
  }

  private renderOrderByDraft(query: SoqlStructuredQuery): TemplateResult {
    return html`<div class="structured-query-order-controls">
      ${this.renderOrderByField('', field => this.addOrderBy(query, field), undefined, this.fieldsFor(query))}
      <vscode-button
        type="button"
        secondary
        aria-label="Cancel new sort field"
        class="structured-query-action"
        data-tooltip="Cancel new sort field"
        @click=${this.cancelAddingOrderBy}
        >${closeIcon}</vscode-button
      >
    </div>`;
  }

  private renderOrderByField(
    value: string,
    onChange: (field: string) => void,
    onDismiss?: () => void,
    fields = this.fields,
    editor?: OrderByEditor
  ): TemplateResult {
    return html`<soql-search-select
      data-order-by-picker=${editor ? JSON.stringify(editor) : nothing}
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
      data-order-by-picker=${JSON.stringify({ address: query.address, field: expression.field })}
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
    const count = query.orderBy.length;
    return `${count} sort field${count === 1 ? '' : 's'}`;
  }

  private selectSummary(query: SoqlStructuredQuery): string {
    const fieldCount = query.fields.filter(field => field.kind === 'field').length;
    const subqueryCount = query.fields.filter(field => field.kind === 'subquery').length;
    const parts = [
      query.from ?? 'Unknown object',
      `${fieldCount} field${fieldCount === 1 ? '' : 's'}`,
      `${subqueryCount} subquer${subqueryCount === 1 ? 'y' : 'ies'}`
    ];
    return parts.join(' · ');
  }

  private whereSummary(where: SoqlStructuredWhere): string {
    if (where.kind === 'unsupported') return 'Unsupported expression';
    const count = this.indexWhereLeaves(where).length;
    return `${count} condition${count === 1 ? '' : 's'}`;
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
    isNotUndefined(this.appendingWhereCondition) && this.addressesEqual(this.appendingWhereCondition.address, address);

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
    this.editingLimitAddress = query.address;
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

  private readonly startEditingOrderByField = async (address: SoqlScopeAddress, field: string): Promise<void> => {
    this.editingOrderByField = { address, field };
    await this.updateComplete;
    await this.orderByPicker(address, field)?.open();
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

  private readonly startEditingLimit = (address: SoqlScopeAddress): void => {
    this.editingLimitAddress = address;
  };

  private readonly changeLimit = (query: SoqlStructuredQuery, event: Event): void => {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement) || !('value' in target) || typeof target.value !== 'string') return;
    this.editingLimitAddress = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'LimitChanged',
        limit: soqlLimitFromInput(target.value),
        scopeAddress: query.address
      })
    );
  };

  private readonly stopEditingLimitOnEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    this.editingLimitAddress = undefined;
  };

  private readonly startEditingNullOrdering = async (address: SoqlScopeAddress, field: string): Promise<void> => {
    this.editingNullOrdering = { address, field };
    await this.updateComplete;
    await this.orderByPicker(address, field)?.open();
  };

  private readonly stopEditingOrderByField = (): void => {
    this.editingOrderByField = undefined;
  };

  private readonly stopEditingNullOrdering = (): void => {
    this.editingNullOrdering = undefined;
  };

  private orderByPicker(address: SoqlScopeAddress, field: string): OpenableSearchSelect | undefined {
    const key = JSON.stringify({ address, field });
    return Array.from(this.renderRoot.querySelectorAll<OpenableSearchSelect>('[data-order-by-picker]')).find(
      picker => picker.dataset.orderByPicker === key
    );
  }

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
      query.fields.length > 0 || query.orderBy.length > 0 || isNotUndefined(query.where) || isNotUndefined(query.limit)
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
        scopeAddress: query.address,
        scopeOrderBy: query.orderBy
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
        scopeAddress: query.address,
        scopeOrderBy: query.orderBy
      })
    );
  };

  private readonly removeOrderBy = (query: SoqlStructuredQuery, fieldName: string): void => {
    if (
      this.editingOrderByField?.field === fieldName &&
      this.addressesEqual(this.editingOrderByField.address, query.address)
    )
      this.editingOrderByField = undefined;
    if (
      this.editingNullOrdering?.field === fieldName &&
      this.addressesEqual(this.editingNullOrdering.address, query.address)
    )
      this.editingNullOrdering = undefined;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByRemoved',
        fieldName,
        scopeAddress: query.address,
        scopeOrderBy: query.orderBy
      })
    );
  };

  private readonly removeOrderByClause = (query: SoqlStructuredQuery, event: Event): void => {
    event.stopPropagation();
    this.expandClause(query.address, 'orderBy');
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'OrderByCleared',
        scopeAddress: query.address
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
