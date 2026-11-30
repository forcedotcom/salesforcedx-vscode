/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-progress-ring/index.js';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { createInitialSoqlBuilderState, type SoqlBuilderState } from '../domain.js';
import { soqlBuilderElementStyles } from './soqlBuilderElement.styles.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

export { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

export type SoqlBuilderLabels = {
  readonly allRows: string;
  readonly clearAllFields: string;
  readonly count: string;
  readonly fields: string;
  readonly from: string;
  readonly inputs: string;
  readonly invalidLimit: string;
  readonly limit: string;
  readonly limitPlaceholder: string;
  readonly loading: string;
  readonly noDefaultOrg: string;
  readonly noResults: string;
  readonly query: string;
  readonly queryPlan: string;
  readonly queryPlanRunning: string;
  readonly runQuery: string;
  readonly runQueryRunning: string;
  readonly selectAllFields: string;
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
    const canRunQuery = !state.hasNoDefaultOrg && state.query.sObject !== undefined && state.query.fields.length > 0;
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty statement must still render as `nothing`, unlike a merely-unset one; `??` would not collapse ''
    const queryPreview = state.query.originalSoqlStatement ? state.query.originalSoqlStatement : nothing;
    return html`
      <main>
        ${state.errorMessage || state.hasNoDefaultOrg
          ? html`<p class="warning" role="alert">${state.errorMessage ?? this.labels.noDefaultOrg}</p>`
          : html`
              <div class="content">
                <form
                  class="form"
                  aria-label=${this.labels.inputs}
                  aria-busy=${state.isObjectsLoading || state.isFieldsLoading ? 'true' : 'false'}
                  @submit=${this.preventSubmit}
                >
                  <div class="control">
                    <soql-builder-from
                      .invalid=${hasRecoverableFromError}
                      .isLoading=${state.isObjectsLoading}
                      .labels=${{
                        from: this.labels.from,
                        loading: this.labels.loading,
                        noResults: this.labels.noResults
                      }}
                      .objects=${state.metadata.objects}
                      .selectedObjectName=${state.query.sObject}
                    ></soql-builder-from>
                  </div>
                  <div class="control">
                    <soql-builder-fields
                      .disabled=${state.query.sObject === undefined}
                      .fields=${state.metadata.fields}
                      .invalid=${hasRecoverableFieldsError}
                      .isLoading=${state.isFieldsLoading}
                      .labels=${{
                        clearAll: this.labels.clearAllFields,
                        count: this.labels.count,
                        fields: this.labels.fields,
                        loading: this.labels.loading,
                        noResults: this.labels.noResults,
                        selectAll: this.labels.selectAllFields
                      }}
                      .selectedFieldNames=${state.query.fields}
                    ></soql-builder-fields>
                  </div>
                  <div class="control">
                    <soql-builder-limit
                      .allRows=${state.query.allRows}
                      .labels=${{
                        allRows: this.labels.allRows,
                        invalid: this.labels.invalidLimit,
                        limit: this.labels.limit,
                        placeholder: this.labels.limitPlaceholder
                      }}
                      .limit=${state.query.limit}
                      .recoverableErrorMessage=${recoverableLimitError?.message}
                    ></soql-builder-limit>
                  </div>
                </form>
                <section class="preview" role="status" aria-live="polite">
                  <div class="preview-title">${this.labels.query}</div>
                  <pre data-testid="query-preview">${queryPreview}</pre>
                </section>
              </div>
            `}
        <section class="actions" aria-label=${this.labels.query}>
          <vscode-button ?disabled=${!canRunQuery || state.isQueryRunning} @click=${this.runQuery}
            >${this.labels.runQuery}</vscode-button
          >
          <vscode-button ?disabled=${!canRunQuery || state.isQueryPlanRunning} @click=${this.getQueryPlan}
            >${this.labels.queryPlan}</vscode-button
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
        </section>
      </main>
    `;
  }

  private readonly preventSubmit = (event: SubmitEvent): void => event.preventDefault();

  private readonly runQuery = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'RunQueryRequested' }));
  };

  private readonly getQueryPlan = (): void => {
    this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'QueryPlanRequested' }));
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
