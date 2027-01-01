/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState, SoqlScopeAddress } from '../domain.js';
import { isNotUndefined } from 'effect/Predicate';
import { html, LitElement, nothing } from 'lit';
import { property } from 'lit/decorators/property.js';
import { relationshipOptions, sortOptions } from '../optionPresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchSelectElement.js';

export type SoqlFromLabels = {
  readonly from: string;
  readonly loading: string;
  readonly noResults: string;
};

export class SoqlFromElement extends LitElement {
  @property({ type: Boolean })
  public accessor invalid = false;

  @property({ type: Boolean })
  public accessor isLoading = false;

  @property({ attribute: false })
  public accessor labels!: SoqlFromLabels;

  @property({ attribute: false })
  public accessor objects: SoqlBuilderState['metadata']['objects'] = [];

  @property({ attribute: false })
  public accessor childRelationships: SoqlBuilderState['metadata']['childRelationships'] | undefined;

  @property({ attribute: false })
  public accessor selectedObjectName: string | undefined;

  @property({ attribute: false })
  public accessor scopeAddress: SoqlScopeAddress | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    // Keep the form-associated VSCode select in the builder form's tree. A nested shadow root would prevent
    // ElementInternals from discovering that outer form.
    return this;
  }

  protected override render() {
    const relationshipObjects = this.childRelationships && relationshipOptions(this.childRelationships);
    const objects = relationshipObjects ?? sortOptions(this.objects);
    const options =
      isNotUndefined(this.selectedObjectName) && !objects.some(object => object.name === this.selectedObjectName)
        ? [{ label: this.selectedObjectName, name: this.selectedObjectName, queryable: true }, ...objects]
        : objects;
    const status = this.isLoading ? this.labels.loading : options.length === 0 ? this.labels.noResults : nothing;

    return html`
      <label class="label" for="soql-object">
        ${this.labels.from}${this.invalid ? html`<span class="required" aria-hidden="true">*</span>` : nothing}
      </label>
      <div class="input">
        <soql-search-select
          id="soql-object"
          name="sObject"
          label=${this.labels.from}
          aria-busy=${this.isLoading ? 'true' : 'false'}
          aria-invalid=${this.invalid ? 'true' : 'false'}
          ?disabled=${this.isLoading}
          ?invalid=${this.invalid}
          .value=${this.selectedObjectName ?? ''}
          .options=${options.map(object => ({ label: object.label, value: object.name }))}
          @change=${this.handleObjectChange}
        ></soql-search-select>
        ${status === nothing ? nothing : html`<span class="status" role="status" aria-live="polite">${status}</span>`}
      </div>
    `;
  }

  private readonly handleObjectChange = (event: Event): void => {
    const select = event.currentTarget;
    if (select instanceof HTMLElement && 'value' in select && typeof select.value === 'string' && select.value) {
      this.dispatchEvent(
        new SoqlBuilderActionEvent({
          _tag: 'ObjectSelected',
          objectName: select.value,
          ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
        })
      );
    }
  };
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-builder-from': SoqlFromElement;
  }
}
