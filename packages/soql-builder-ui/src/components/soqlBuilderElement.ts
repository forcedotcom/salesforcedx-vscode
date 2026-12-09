/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-checkbox/index.js';
import '@vscode-elements/elements/dist/vscode-progress-ring/index.js';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { createInitialSoqlBuilderState, type SoqlBuilderState, type SoqlScopeAddress } from '../domain.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import { soqlBuilderElementStyles } from './soqlBuilderElement.styles.js';
import './soqlStructuredQueryElement.js';

export { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

export type SoqlBuilderLabels = {
  readonly allRows: string;
  readonly add: string;
  readonly addOrderBy: string;
  readonly addSubquery: string;
  readonly subqueryDepthLimit: string;
  readonly and: string;
  readonly canSetDefaultOrg: boolean;
  readonly clearAllFields: string;
  readonly editQueryAnyway: string;
  readonly fields: string;
  readonly field: string;
  readonly filter: string;
  readonly from: string;
  readonly inputs: string;
  readonly invalidLimit: string;
  readonly limit: string;
  readonly limitPlaceholder: string;
  readonly loading: string;
  readonly moveDown: string;
  readonly moveUp: string;
  readonly noDefaultOrg: string;
  readonly noResults: string;
  readonly nulls: string;
  readonly nullsFirst: string;
  readonly nullsLast: string;
  readonly operator: string;
  readonly orderBy: string;
  readonly or: string;
  readonly ascending: string;
  readonly descending: string;
  readonly direction: string;
  readonly query: string;
  readonly queryPlan: string;
  readonly queryPlanRunning: string;
  readonly runQuery: string;
  readonly runQueryRunning: string;
  readonly remove: string;
  readonly removeSortField: string;
  readonly removeFilter: string;
  readonly removeSubquery: string;
  readonly removeSubqueryConfirmation: string;
  readonly saveFilter: string;
  readonly savedSortFields: string;
  readonly cancel: string;
  readonly confirmRemoveSubquery: string;
  readonly selectAllFields: string;
  readonly setDefaultOrg: string;
  readonly scopeNavigation: string;
  readonly scopeNavigationHelp: string;
  readonly syntaxErrorEditInfo: string;
  readonly syntaxErrorTitle: string;
  readonly unsupportedQueryEditInfo: string;
  readonly unsupportedQueryRunInfo: string;
  readonly unsupportedQueryTitle: string;
  readonly useToolingApi: string;
  readonly value: string;
};

export type SoqlBuilderLifecycle = {
  readonly connect: () => void;
  readonly disconnect: () => Promise<void> | void;
};

export class SoqlBuilderElement extends LitElement {
  public static styles = soqlBuilderElementStyles;

  @property({ attribute: false })
  public accessor labels!: SoqlBuilderLabels;

  public lifecycle: SoqlBuilderLifecycle | undefined;

  @property({ attribute: false })
  public accessor viewState: SoqlBuilderState = createInitialSoqlBuilderState();

  @property({ type: Boolean })
  public accessor useToolingApi = false;

  public override connectedCallback(): void {
    super.connectedCallback();
    this.lifecycle?.connect();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    // disconnectedCallback must stay synchronous (Custom Elements contract); attach a catch
    // so a rejected teardown does not surface as a silent unhandled rejection.
    void Promise.resolve(this.lifecycle?.disconnect()).catch(() => {
      // disconnect rejections during teardown are non-actionable
    });
  }

  protected override render() {
    const state = this.viewState;
    const hasRecoverableFromError = state.query.parseErrors.some(error =>
      ['EMPTY', 'INCOMPLETEFROM', 'NOFROM'].includes(error.type)
    );
    const hasRecoverableFieldsError = state.query.parseErrors.some(error =>
      ['EMPTY', 'NOSELECT', 'NOSELECTIONS'].includes(error.type)
    );
    const recoverableLimitError = state.query.parseErrors.find(error => error.type === 'INCOMPLETELIMIT');
    const hasUnrecoverableSyntaxError = state.query.parseErrors.some(
      error =>
        !['EMPTY', 'INCOMPLETEFROM', 'INCOMPLETELIMIT', 'NOFROM', 'NOSELECT', 'NOSELECTIONS'].includes(error.type)
    );
    const unsupportedMessages = state.query.unsupportedSyntax
      .filter(syntax => syntax.reason.reasonCode !== 'unmodeled:empty-condition')
      .map(syntax => syntax.reason.message);
    const isBlockedByQuery =
      !state.notificationsDismissed && (hasUnrecoverableSyntaxError || unsupportedMessages.length > 0);
    const notificationMessages = [...unsupportedMessages, ...state.query.parseErrors.map(error => error.message)];
    const canRunQuery = !state.hasNoDefaultOrg && state.query.sObject !== undefined && state.query.fields.length > 0;
    const editableScope = state.query.scopeNavigation.editableScope;
    const queryWorkspace = state.query.scopeNavigation.queryWorkspace;
    const workspace =
      queryWorkspace && this.addressesEqual(queryWorkspace.queryAddress, state.query.scopeNavigation.focusedAddress)
        ? queryWorkspace
        : undefined;
    // A direct field-list selection is still constrained by its owning query workspace. Keep this separate from
    // `workspace`, which controls whether all clause editors render.
    const owningWorkspace = queryWorkspace;
    const selectedWhere =
      editableScope?.kind === 'condition' || editableScope?.kind === 'conjunctionGroup'
        ? queryWorkspace?.where
        : undefined;
    const parentSObject = workspace?.parentSObject ?? editableScope?.parentSObject;
    const editableFields = editableScope?.kind === 'fieldList' ? editableScope.fields : undefined;
    const hasScopeModel = state.query.scopeNavigation.scopes.length > 0;
    return html`
      <main>
        ${state.errorMessage ? html`<p class="warning" role="alert">${state.errorMessage}</p>` : nothing}
        ${this.renderScopeNavigator(state)} ${this.renderActions(state, canRunQuery)}
        <div class="content">
          <section class="form-container">
            ${state.hasNoDefaultOrg
              ? html`<section class="notification info">
                  <p role="alert">${this.labels.noDefaultOrg}</p>
                  ${this.labels.canSetDefaultOrg
                    ? html`<vscode-button @click=${this.setDefaultOrg}>${this.labels.setDefaultOrg}</vscode-button>`
                    : nothing}
                </section>`
              : isBlockedByQuery
                ? html`<section class="notification warning" role="alert">
                    <strong
                      >${hasUnrecoverableSyntaxError
                        ? this.labels.syntaxErrorTitle
                        : this.labels.unsupportedQueryTitle}</strong
                    >
                    ${hasUnrecoverableSyntaxError
                      ? html`<p>${this.labels.syntaxErrorEditInfo}</p>`
                      : html`<p>${this.labels.unsupportedQueryRunInfo}</p>
                          <p>${this.labels.unsupportedQueryEditInfo}</p>`}
                    <ol>
                      ${notificationMessages.map(message => html`<li>${message}</li>`)}
                    </ol>
                    <vscode-button @click=${this.dismissNotifications}>${this.labels.editQueryAnyway}</vscode-button>
                  </section>`
                : editableScope === undefined && workspace === undefined && hasScopeModel
                  ? nothing
                  : html`<form
                      class="form"
                      aria-label=${this.labels.inputs}
                      aria-busy=${state.isObjectsLoading || state.isFieldsLoading ? 'true' : 'false'}
                      @submit=${this.preventSubmit}
                    >
                      ${workspace !== undefined || editableScope?.kind === 'from' || !hasScopeModel
                        ? html`<div class="control">
                            <soql-builder-from
                              .invalid=${hasRecoverableFromError}
                              .isLoading=${state.isObjectsLoading}
                              .labels=${{
                                from: this.labels.from,
                                loading: this.labels.loading,
                                noResults: this.labels.noResults
                              }}
                              .objects=${state.metadata.objects}
                              .childRelationships=${parentSObject
                                ? (state.metadata.byObjectName?.[parentSObject.toLocaleLowerCase()]
                                    ?.childRelationships ?? [])
                                : undefined}
                              .scopeAddress=${workspace
                                ? workspace.queryAddress
                                : editableScope?.queryAddress.length === 0
                                  ? undefined
                                  : editableScope?.queryAddress}
                              .selectedObjectName=${workspace?.sObject ?? editableScope?.sObject ?? state.query.sObject}
                            ></soql-builder-from>
                          </div>`
                        : nothing}
                      ${workspace !== undefined || editableScope?.kind === 'fieldList' || !hasScopeModel
                        ? html`<div class="control">
                            <soql-builder-fields
                              .canAddSubquery=${owningWorkspace?.canAddSubquery ?? false}
                              .canRemoveSubquery=${owningWorkspace?.canRemoveSubquery ?? false}
                              .childRelationships=${state.metadata.childRelationships}
                              .hasChildSubqueries=${owningWorkspace?.hasChildSubqueries ?? false}
                              .objects=${state.metadata.objects}
                              .parentSObject=${owningWorkspace?.sObject ??
                              editableScope?.sObject ??
                              state.query.sObject}
                              .subqueryValidation=${state.subqueryValidation}
                              .disabled=${(owningWorkspace?.sObject ??
                                editableScope?.sObject ??
                                state.query.sObject) === undefined}
                              .fields=${state.metadata.fields}
                              .invalid=${hasRecoverableFieldsError}
                              .isLoading=${state.isFieldsLoading}
                              .labels=${{
                                addSubquery: this.labels.addSubquery,
                                cancel: this.labels.cancel,
                                confirmRemoveSubquery: this.labels.confirmRemoveSubquery,
                                removeSubquery: this.labels.removeSubquery,
                                removeSubqueryConfirmation: this.labels.removeSubqueryConfirmation,
                                subqueryDepthLimit: this.labels.subqueryDepthLimit,
                                clearAll: this.labels.clearAllFields,
                                fields: this.labels.fields,
                                loading: this.labels.loading,
                                noResults: this.labels.noResults,
                                selectAll: this.labels.selectAllFields
                              }}
                              .scopeAddress=${owningWorkspace
                                ? owningWorkspace.queryAddress
                                : editableScope?.queryAddress.length === 0
                                  ? undefined
                                  : editableScope?.queryAddress}
                              .selectedFieldNames=${workspace?.fields ?? editableFields ?? state.query.fields}
                            ></soql-builder-fields>
                          </div>`
                        : nothing}
                      ${workspace !== undefined ||
                      editableScope?.kind === 'conjunctionGroup' ||
                      editableScope?.kind === 'condition' ||
                      !hasScopeModel
                        ? html`<div class="control where-control">
                            <soql-builder-where
                              .andOr=${workspace
                                ? workspace.where.andOr
                                : selectedWhere
                                  ? selectedWhere.andOr
                                  : state.query.where.andOr}
                              .conditions=${workspace
                                ? workspace.where.conditions
                                : selectedWhere
                                  ? selectedWhere.conditions
                                  : state.query.where.conditions}
                              .root=${workspace
                                ? workspace.where.root
                                : selectedWhere
                                  ? selectedWhere.root
                                  : state.query.where.root}
                              .scopeAddress=${workspace?.queryAddress ?? editableScope?.address}
                              .canRemoveWhere=${workspace?.canRemoveWhere ?? false}
                              .fields=${state.metadata.fields}
                              .isLoading=${state.isFieldsLoading}
                              .labels=${{
                                add: this.labels.add,
                                and: this.labels.and,
                                field: this.labels.field,
                                filter: this.labels.filter,
                                removeFilter: this.labels.removeFilter,
                                saveFilter: this.labels.saveFilter,
                                operator: this.labels.operator,
                                or: this.labels.or,
                                remove: this.labels.remove,
                                value: this.labels.value
                              }}
                            ></soql-builder-where>
                          </div>`
                        : nothing}
                      ${(workspace !== undefined || editableScope?.kind === 'orderBy' || !hasScopeModel) &&
                      !this.isRootOrderByFocused(state)
                        ? html`<div class="control order-by-control">
                            <soql-builder-order-by
                              .fields=${state.metadata.fields}
                              .isLoading=${state.isFieldsLoading}
                              .labels=${{
                                addOrderBy: this.labels.addOrderBy,
                                ascending: this.labels.ascending,
                                descending: this.labels.descending,
                                direction: this.labels.direction,
                                loading: this.labels.loading,
                                noResults: this.labels.noResults,
                                nulls: this.labels.nulls,
                                nullsFirst: this.labels.nullsFirst,
                                nullsLast: this.labels.nullsLast,
                                orderBy: this.labels.orderBy,
                                moveDown: this.labels.moveDown,
                                moveUp: this.labels.moveUp,
                                removeSortField: this.labels.removeSortField,
                                savedSortFields: this.labels.savedSortFields
                              }}
                              .orderBy=${state.query.orderBy}
                            ></soql-builder-order-by>
                          </div>`
                        : nothing}
                      ${workspace !== undefined || editableScope?.kind === 'limit' || !hasScopeModel
                        ? html`<div class="control">
                            <soql-builder-limit
                              .allRows=${state.query.allRows}
                              .labels=${{
                                allRows: this.labels.allRows,
                                invalid: this.labels.invalidLimit,
                                limit: this.labels.limit,
                                placeholder: this.labels.limitPlaceholder
                              }}
                              .limit=${workspace?.limit ?? owningWorkspace?.limit ?? state.query.limit}
                              .recoverableErrorMessage=${recoverableLimitError?.message}
                              .showAllRows=${false}
                              .scopeAddress=${workspace?.queryAddress ??
                              owningWorkspace?.queryAddress ??
                              editableScope?.queryAddress}
                            ></soql-builder-limit>
                          </div>`
                        : nothing}
                    </form>`}
          </section>
        </div>
      </main>
    `;
  }

  private renderActions(state: SoqlBuilderState, canRunQuery: boolean) {
    return html`<section class="actions" aria-label=${this.labels.query}>
      <vscode-button ?disabled=${!canRunQuery || state.isQueryRunning} @click=${this.runQuery}
        >${this.labels.runQuery}</vscode-button
      >
      <vscode-button ?disabled=${!canRunQuery || state.isQueryPlanRunning} @click=${this.getQueryPlan}
        >${this.labels.queryPlan}</vscode-button
      >
      <vscode-checkbox name="allRows" .checked=${state.query.allRows} @change=${this.changeAllRows}
        >${this.labels.allRows}</vscode-checkbox
      >
      <vscode-checkbox name="useToolingApi" .checked=${this.useToolingApi} @change=${this.changeUseToolingApi}
        >${this.labels.useToolingApi}</vscode-checkbox
      >
      ${state.isQueryRunning
        ? html`<span class="action-progress" role="status"
            ><vscode-progress-ring aria-hidden="true"></vscode-progress-ring>${this.labels.runQueryRunning}</span
          >`
        : nothing}
      ${state.isQueryPlanRunning
        ? html`<span class="action-progress" role="status"
            ><vscode-progress-ring aria-hidden="true"></vscode-progress-ring>${this.labels.queryPlanRunning}</span
          >`
        : nothing}
    </section>`;
  }

  private renderScopeNavigator(viewState: SoqlBuilderState) {
    return html`<section class="scope-navigator preview" aria-label="Structured query preview">
      <div class="preview-title">${this.labels.query}</div>
      <soql-structured-query
        data-testid="query-preview"
        .fields=${viewState.metadata.fields}
        .isFieldsLoading=${viewState.isFieldsLoading}
        .labels=${{
          from: this.labels.from,
          limit: this.labels.limit,
          orderBy: this.labels.orderBy,
          select: 'SELECT',
          where: this.labels.filter
        }}
        .orderBy=${viewState.query.orderBy}
        .orderByLabels=${{
          ascending: this.labels.ascending,
          descending: this.labels.descending,
          loading: this.labels.loading,
          noResults: this.labels.noResults,
          nulls: this.labels.nulls,
          nullsFirst: this.labels.nullsFirst,
          nullsLast: this.labels.nullsLast,
          removeSortField: this.labels.removeSortField
        }}
        .focusedAddress=${viewState.query.scopeNavigation.focusedAddress}
        .query=${viewState.query.structured}
      ></soql-structured-query>
    </section>`;
  }

  private readonly addressesEqual = (left: SoqlScopeAddress, right: SoqlScopeAddress | undefined): boolean =>
    left.length === right?.length &&
    left.every((segment, index) => JSON.stringify(segment) === JSON.stringify(right?.[index]));

  private isRootOrderByFocused(state: SoqlBuilderState): boolean {
    return this.addressesEqual([{ clause: 'orderBy' }], state.query.scopeNavigation.focusedAddress);
  }

  private readonly preventSubmit = (event: SubmitEvent): void => event.preventDefault();

  private readonly runQuery = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'RunQueryRequested', tooling: this.useToolingApi }));
  };

  private readonly changeUseToolingApi = (event: Event): void => {
    const checkbox = event.currentTarget;
    if (checkbox !== null && 'checked' in checkbox && typeof checkbox.checked === 'boolean') {
      this.useToolingApi = checkbox.checked;
    }
  };

  private readonly changeAllRows = (event: Event): void => {
    const checkbox = event.currentTarget;
    if (checkbox !== null && 'checked' in checkbox && typeof checkbox.checked === 'boolean') {
      this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'AllRowsChanged', allRows: checkbox.checked }));
    }
  };

  private readonly getQueryPlan = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'QueryPlanRequested' }));
  };

  private readonly dismissNotifications = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'NotificationsDismissed' }));
  };

  private readonly setDefaultOrg = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'SetDefaultOrgRequested' }));
  };
}

declare global {
  interface HTMLElementEventMap {
    'soql-builder-action': SoqlBuilderActionEvent;
  }

  interface HTMLElementTagNameMap {
    'soql-builder-app': SoqlBuilderElement;
  }
}
