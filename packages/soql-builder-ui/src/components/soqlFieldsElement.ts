/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState, SoqlScopeAddress } from '../domain.js';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';
import { relationshipOptions, selectedFirstOptions } from '../optionPresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchMultiSelectElement.js';
import './soqlSearchSelectElement.js';

type SoqlFieldsLabels = {
  readonly addSubquery: string;
  readonly cancel: string;
  readonly confirmRemoveSubquery: string;
  readonly removeSubquery: string;
  readonly removeSubqueryConfirmation: string;
  readonly subqueryDepthLimit: string;
  readonly clearAll: string;
  readonly fields: string;
  readonly loading: string;
  readonly noResults: string;
  readonly selectAll: string;
};

export class SoqlFieldsElement extends LitElement {
  @property({ attribute: false })
  public accessor objects: SoqlBuilderState['metadata']['objects'] = [];

  @property({ attribute: false })
  public accessor childRelationships: SoqlBuilderState['metadata']['childRelationships'] = [];

  @property({ type: Boolean })
  public accessor canAddSubquery = false;

  @property({ type: Boolean })
  public accessor canRemoveSubquery = false;

  @property({ type: Boolean })
  public accessor hasChildSubqueries = false;

  @property({ attribute: false })
  public accessor parentSObject: string | undefined;

  @property({ attribute: false })
  public accessor subqueryValidation: { readonly childSObject: string; readonly parentSObject: string } | undefined;

  @property({ type: Boolean })
  public accessor disabled = false;

  @property({ attribute: false })
  public accessor fields: SoqlBuilderState['metadata']['fields'] = [];

  @property({ type: Boolean })
  public accessor invalid = false;

  @property({ type: Boolean })
  public accessor isLoading = false;

  @property({ attribute: false })
  public accessor labels!: SoqlFieldsLabels;

  @property({ attribute: false })
  public accessor selectedFieldNames: readonly string[] = [];

  @property({ attribute: false })
  public accessor scopeAddress: SoqlScopeAddress | undefined;

  @state()
  private accessor isConfirmingSubqueryRemoval = false;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    // Keep the form-associated VSCode controls in the builder form's tree. A nested shadow root would prevent
    // ElementInternals from discovering that outer form.
    return this;
  }

  protected override render() {
    const controlsDisabled = this.disabled;
    // Preserve selected query order and spelling, then apply shared ordering to every other field.
    const fields = selectedFirstOptions(this.selectedFieldNames, this.fields);
    const status = this.isLoading
      ? this.labels.loading
      : fields.length === 0 && !controlsDisabled
        ? this.labels.noResults
        : nothing;
    const relationships = relationshipOptions(this.childRelationships);

    return html`
      <label class="label" for="soql-fields">
        ${this.labels.fields}${this.invalid ? html`<span class="required" aria-hidden="true">*</span>` : nothing}
      </label>
      <div class="input fields-input">
        <soql-search-multi-select
          id="soql-fields"
          name="fields"
          label=${this.labels.fields}
          aria-busy=${this.isLoading ? 'true' : 'false'}
          aria-invalid=${this.invalid ? 'true' : 'false'}
          ?disabled=${controlsDisabled}
          ?invalid=${this.invalid}
          .value=${this.selectedFieldNames}
          .options=${fields.map(field => ({
            label: field.name === field.label ? field.name : `${field.name} — ${field.label}`,
            value: field.name
          }))}
          @change=${this.handleFieldsChange}
        ></soql-search-multi-select>
        ${this.scopeAddress
          ? html`<div class="subquery-actions">
                <soql-search-select
                  name="subquerySObject"
                  label=${this.labels.addSubquery}
                  placeholder=${this.labels.addSubquery}
                  ?disabled=${controlsDisabled || !this.canAddSubquery || relationships.length === 0}
                  .options=${relationships.map(relationship => ({
                    label: relationship.label,
                    value: relationship.name
                  }))}
                  @change=${this.handleSubqueryAdd}
                ></soql-search-select>
                ${this.canRemoveSubquery
                  ? html`<vscode-button
                      type="button"
                      secondary
                      ?disabled=${controlsDisabled}
                      @click=${this.requestSubqueryRemoval}
                      >${this.labels.removeSubquery}</vscode-button
                    >`
                  : nothing}
              </div>
              ${this.isConfirmingSubqueryRemoval
                ? html`<div class="subquery-removal-confirmation" role="alert">
                    <span>${this.labels.removeSubqueryConfirmation}</span>
                    <vscode-button type="button" secondary @click=${this.cancelSubqueryRemoval}
                      >${this.labels.cancel}</vscode-button
                    >
                    <vscode-button type="button" @click=${this.confirmSubqueryRemoval}
                      >${this.labels.confirmRemoveSubquery}</vscode-button
                    >
                  </div>`
                : nothing}`
          : nothing}
        ${this.scopeAddress && !this.canAddSubquery
          ? html`<span class="status" role="status">${this.labels.subqueryDepthLimit}</span>`
          : nothing}
        <div class="field-actions">
          <vscode-button
            type="button"
            secondary
            ?disabled=${controlsDisabled || this.fields.length === 0}
            @click=${this.handleSelectAll}
            >${this.labels.selectAll}</vscode-button
          >
          <vscode-button
            type="button"
            secondary
            ?disabled=${controlsDisabled || this.selectedFieldNames.length === 0}
            @click=${this.handleClearAll}
            >${this.labels.clearAll}</vscode-button
          >
          ${this.subqueryValidation
            ? html`<span class="validation-error" role="alert"
                >Added ${this.subqueryValidation.childSObject} directly because no child relationship from
                ${this.subqueryValidation.parentSObject} was found.</span
              >`
            : nothing}
        </div>
        ${status === nothing ? nothing : html`<span class="status" role="status" aria-live="polite">${status}</span>`}
      </div>
    `;
  }

  private readonly handleFieldsChange = (event: Event): void => {
    const select = event.currentTarget;
    if (select instanceof HTMLElement && 'value' in select && Array.isArray(select.value)) {
      this.publishFieldsSelected(select.value);
    }
  };

  private publishFieldsSelected(fieldNames: readonly string[]): void {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'FieldsSelected',
        fieldNames: [...fieldNames],
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  }

  private readonly handleSelectAll = (): void => {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'AllFieldsSelected',
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  };

  private readonly handleClearAll = (): void => {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'AllFieldsCleared',
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  };

  private readonly handleSubqueryAdd = (event: Event): void => {
    const select = event.currentTarget;
    if (
      !(select instanceof HTMLElement) ||
      !('value' in select) ||
      typeof select.value !== 'string' ||
      !this.scopeAddress ||
      !this.parentSObject ||
      !select.value
    )
      return;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'SubqueryAdded',
        childSObject: select.value,
        parentSObject: this.parentSObject,
        scopeAddress: this.scopeAddress
      })
    );
  };

  private readonly requestSubqueryRemoval = (): void => {
    if (this.hasChildSubqueries) {
      this.isConfirmingSubqueryRemoval = true;
      return;
    }
    this.removeSubquery();
  };

  private readonly cancelSubqueryRemoval = (): void => {
    this.isConfirmingSubqueryRemoval = false;
  };

  private readonly confirmSubqueryRemoval = (): void => {
    this.isConfirmingSubqueryRemoval = false;
    this.removeSubquery();
  };

  private removeSubquery(): void {
    if (this.scopeAddress)
      this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'SubqueryRemoved', scopeAddress: this.scopeAddress }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-builder-fields': SoqlFieldsElement;
  }
}
