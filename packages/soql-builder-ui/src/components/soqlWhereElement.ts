/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  SoqlBuilderState,
  SoqlScopeAddress,
  SoqlWhereCondition,
  SoqlWhereLeaf,
  SoqlWhereNode
} from '../domain.js';
import type { UiOperatorValue } from '@salesforce/soql-model';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { property } from 'lit/decorators/property.js';
import { queryAll } from 'lit/decorators/query-all.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';
import {
  displayWhereValue,
  isWhereOperatorValue,
  operatorForCondition,
  validateWhereCondition,
  whereOperatorOptions,
  type WhereConditionValidation
} from '../wherePresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

export type SoqlWhereLabels = {
  readonly add: string;
  readonly and: string;
  readonly field: string;
  readonly filter: string;
  readonly operator: string;
  readonly or: string;
  readonly remove: string;
  readonly removeFilter: string;
  readonly value: string;
};

type Draft = {
  readonly fieldName: string;
  readonly index: number;
  readonly operator: UiOperatorValue;
  readonly value: string;
};

const blankDraft = (index: number): Draft => ({ fieldName: '', index, operator: 'EQ', value: '' });

const hasStringValue = (value: unknown): value is { readonly value: string } =>
  typeof value === 'object' && value !== null && 'value' in value && typeof value.value === 'string';

const isWhereLeaf = (node: SoqlWhereNode): node is SoqlWhereLeaf =>
  node.kind === 'fieldCompare' || node.kind === 'includes' || node.kind === 'inList';

const draftForCondition = ({ condition, index }: SoqlWhereCondition): Draft => ({
  fieldName: condition.field.fieldName,
  index,
  operator: operatorForCondition(condition),
  value: displayWhereValue(condition)
});

export class SoqlWhereElement extends LitElement {
  @property({ attribute: false })
  public accessor conditions: readonly SoqlWhereCondition[] = [];

  @property({ attribute: false })
  public accessor root: SoqlWhereNode | undefined;

  @property({ attribute: false })
  public accessor scopeAddress: SoqlScopeAddress | undefined;

  @property({ attribute: false })
  public accessor fields: SoqlBuilderState['metadata']['fields'] = [];

  @property({ type: Boolean })
  public accessor isLoading = false;

  @property({ type: Boolean })
  public accessor canRemoveWhere = false;

  @property({ attribute: false })
  public accessor labels!: SoqlWhereLabels;

  @property()
  public accessor andOr: 'AND' | 'OR' | undefined;

  @queryAll('vscode-button[data-remove]')
  private accessor removeButtons!: NodeListOf<HTMLElement>;

  @queryAll('vscode-single-select[data-where-select]')
  private accessor selects!: NodeListOf<HTMLElement & { updateComplete: Promise<unknown>; value: string }>;

  @state()
  private accessor drafts: readonly Draft[] = [];

  private inputFiber: Fiber.RuntimeFiber<void, never> | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    // Keep the form-associated VSCode controls in the builder form's tree.
    return this;
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('conditions')) {
      this.cancelPendingInput();
      this.drafts = this.conditions.map(draftForCondition);
    }
  }

  protected override updated(): void {
    // Adding describe metadata replaces the temporary parsed-field option. Reapply controlled values only after the
    // select's option controller has processed its slot, otherwise it falls back to the placeholder.
    for (const select of this.selects) {
      const index = Number(select.dataset.index);
      const draft = this.drafts.find(candidate => candidate.index === index);
      const kind = select.dataset.whereSelect;
      if (!draft || (kind !== 'field' && kind !== 'operator')) continue;
      const value = kind === 'field' ? draft.fieldName : draft.operator;
      void select.updateComplete.then(() => {
        select.value = value;
      });
    }
  }

  public override disconnectedCallback(): void {
    this.cancelPendingInput();
    super.disconnectedCallback();
  }

  protected override render() {
    if (this.root) return this.renderTreeEditor(this.root);
    const last = this.drafts.at(-1);
    const canAdd = last === undefined || this.validate(last)._tag === 'Valid';
    return html`
      <fieldset class="where-editor" ?disabled=${this.isLoading} aria-label=${this.labels.filter}>
        <legend>${this.labels.filter}</legend>
        ${this.renderRemoveWhere()}
        ${this.drafts.length > 1
          ? html`<div class="where-conjunction" role="group" aria-label=${this.labels.filter}>
              <vscode-button
                type="button"
                secondary
                ?disabled=${!this.canChangeConjunction()}
                @click=${() => this.changeConjunction('AND')}
                >${this.labels.and}</vscode-button
              >
              <vscode-button
                type="button"
                secondary
                ?disabled=${!this.canChangeConjunction()}
                @click=${() => this.changeConjunction('OR')}
                >${this.labels.or}</vscode-button
              >
            </div>`
          : nothing}
        ${repeat(
          this.drafts,
          draft => draft.index,
          draft => this.renderDraft(draft)
        )}
        <vscode-button type="button" secondary ?disabled=${!canAdd} @click=${this.addDraft}
          >${this.labels.add}</vscode-button
        >
      </fieldset>
    `;
  }

  private renderTreeEditor(root: SoqlWhereNode) {
    return html`
      <fieldset class="where-editor" ?disabled=${this.isLoading} aria-label=${this.labels.filter}>
        <legend>${this.labels.filter}</legend>
        ${this.renderRemoveWhere()} ${this.renderWhereNode(root, [])}
      </fieldset>
    `;
  }

  private renderWhereNode(node: SoqlWhereNode, path: readonly ('left' | 'right' | 'condition')[]): TemplateResult {
    if (node.kind === 'andOr') {
      return html`<section class="where-group" data-path=${path.join('.')}>
        ${this.renderWhereNode(node.left, [...path, 'left'])}
        <div class="where-conjunction" role="group" aria-label=${this.labels.filter}>
          <vscode-button type="button" secondary @click=${() => this.changeTreeConjunction(path, 'AND')}
            >${this.labels.and}</vscode-button
          >
          <vscode-button type="button" secondary @click=${() => this.changeTreeConjunction(path, 'OR')}
            >${this.labels.or}</vscode-button
          >
        </div>
        ${this.renderWhereNode(node.right, [...path, 'right'])}
      </section>`;
    }
    if (node.kind === 'nested') {
      return html`<section class="where-group where-nested" aria-label="Parenthesized filter group">
        ${this.renderWhereNode(node.condition, [...path, 'condition'])}
      </section>`;
    }
    if (node.kind === 'not') {
      return html`<section class="where-group where-not" aria-label="Negated filter group">
        <strong>NOT</strong>
        ${this.renderWhereNode(node.condition, [...path, 'condition'])}
      </section>`;
    }
    return isWhereLeaf(node) ? this.renderTreeLeaf(node, path) : html``;
  }

  private renderTreeLeaf(node: SoqlWhereLeaf, path: readonly ('left' | 'right' | 'condition')[]): TemplateResult {
    const fieldName = node.field.fieldName;
    const operator = operatorForCondition(node);
    const value = displayWhereValue(node);
    return html`<div class="where-row" data-path=${path.join('.')}>
      <label
        >${this.labels.field}
        <vscode-single-select
          .value=${fieldName}
          label=${this.labels.field}
          @change=${(event: Event) =>
            this.updateTreeLeaf(path, node, {
              fieldName: hasStringValue(event.currentTarget) ? event.currentTarget.value : fieldName
            })}
        >
          <vscode-option value="">${this.labels.field}</vscode-option>
          ${this.fieldOptions(fieldName).map(
            field => html`<vscode-option value=${field.name}>${field.label}</vscode-option>`
          )}
        </vscode-single-select>
      </label>
      <label
        >${this.labels.operator}
        <vscode-single-select
          .value=${operator}
          label=${this.labels.operator}
          @change=${(event: Event) => {
            if (hasStringValue(event.currentTarget) && isWhereOperatorValue(event.currentTarget.value)) {
              this.updateTreeLeaf(path, node, { operator: event.currentTarget.value });
            }
          }}
        >
          ${whereOperatorOptions.map(
            option => html`<vscode-option value=${option.value}>${option.displayValue}</vscode-option>`
          )}
        </vscode-single-select>
      </label>
      <label
        >${this.labels.value}
        <vscode-textfield
          .value=${value}
          label=${this.labels.value}
          @change=${(event: Event) => {
            if (hasStringValue(event.currentTarget))
              this.updateTreeLeaf(path, node, { value: event.currentTarget.value });
          }}
        ></vscode-textfield>
      </label>
      <vscode-button
        type="button"
        secondary
        data-remove
        aria-label=${`${this.labels.remove} filter`}
        @click=${() => this.removeTreeNode(path)}
        >${this.labels.remove}</vscode-button
      >
    </div>`;
  }

  private renderRemoveWhere(): TemplateResult | typeof nothing {
    return this.canRemoveWhere
      ? html`<div class="where-actions">
          <vscode-button type="button" secondary @click=${this.removeWhere}>${this.labels.removeFilter}</vscode-button>
        </div>`
      : nothing;
  }

  private renderDraft(draft: Draft) {
    const validation = this.validate(draft);
    const criteriaError = validation._tag === 'Invalid' ? validation.criteriaError : undefined;
    const operatorError = validation._tag === 'Invalid' ? validation.operatorError : undefined;
    return html`<div class="where-row" data-index=${draft.index}>
      <label
        >${this.labels.field}
        <vscode-single-select
          data-index=${draft.index}
          data-where-select="field"
          .value=${draft.fieldName}
          label=${this.labels.field}
          @change=${(event: Event) => this.changeField(draft.index, event)}
        >
          <vscode-option value="">${this.labels.field}</vscode-option>
          ${this.fieldOptions(draft.fieldName).map(
            field => html`<vscode-option value=${field.name}>${field.label}</vscode-option>`
          )}
        </vscode-single-select>
      </label>
      <label
        >${this.labels.operator}
        <vscode-single-select
          data-index=${draft.index}
          data-where-select="operator"
          .value=${draft.operator}
          label=${this.labels.operator}
          .invalid=${operatorError !== undefined}
          @change=${(event: Event) => this.changeOperator(draft.index, event)}
        >
          ${whereOperatorOptions.map(
            option => html`<vscode-option value=${option.value}>${option.displayValue}</vscode-option>`
          )}
        </vscode-single-select>
        ${operatorError === undefined
          ? nothing
          : html`<span class="validation-error" role="alert">${operatorError}</span>`}
      </label>
      <label
        >${this.labels.value}
        <vscode-textfield
          .value=${draft.value}
          label=${this.labels.value}
          .invalid=${criteriaError !== undefined}
          @input=${(event: Event) => this.changeValue(draft.index, event)}
          @change=${(event: Event) => this.changeValue(draft.index, event)}
          @keyup=${(event: Event) => this.changeValue(draft.index, event)}
          @paste=${(event: Event) => this.changeValue(draft.index, event)}
        ></vscode-textfield>
        ${criteriaError === undefined
          ? nothing
          : html`<span class="validation-error" role="alert">${criteriaError}</span>`}
      </label>
      <vscode-button
        type="button"
        secondary
        data-remove
        aria-label=${`${this.labels.remove} ${draft.index + 1}`}
        @click=${() => this.removeDraft(draft.index)}
        >${this.labels.remove}</vscode-button
      >
    </div>`;
  }

  private validate(draft: Draft): WhereConditionValidation {
    return validateWhereCondition(this.fields, draft.fieldName, draft.operator, draft.value);
  }

  private fieldOptions(
    selectedFieldName: string
  ): readonly Pick<SoqlBuilderState['metadata']['fields'][number], 'label' | 'name'>[] {
    const fields = this.fields.filter(field => field.filterable);
    return selectedFieldName && !fields.some(field => field.name === selectedFieldName)
      ? [{ label: selectedFieldName, name: selectedFieldName }, ...fields]
      : fields;
  }

  private changeTreeConjunction(path: readonly ('left' | 'right' | 'condition')[], andOr: 'AND' | 'OR'): void {
    if (!this.root) return;
    const node = this.nodeAtPath(this.root, path);
    if (node?.kind !== 'andOr') return;
    this.publishRoot(this.replaceAtPath(this.root, path, { ...node, andOr }));
  }

  private updateTreeLeaf(
    path: readonly ('left' | 'right' | 'condition')[],
    node: SoqlWhereLeaf,
    next: { readonly fieldName?: string; readonly operator?: UiOperatorValue; readonly value?: string }
  ): void {
    if (!this.root) return;
    const fieldName = next.fieldName ?? node.field.fieldName;
    const operator = next.operator ?? operatorForCondition(node);
    const value = next.value ?? displayWhereValue(node);
    const validation = validateWhereCondition(this.fields, fieldName, operator, value);
    if (validation._tag !== 'Valid') return;
    const condition = validation.condition;
    const replacement: SoqlWhereNode = condition.compareValue
      ? { ...condition, kind: 'fieldCompare' }
      : { ...condition, kind: operator === 'INCLUDES' || operator === 'EXCLUDES' ? 'includes' : 'inList' };
    this.publishRoot(this.replaceAtPath(this.root, path, replacement));
  }

  private publishRoot(root: SoqlWhereNode): void {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        root,
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  }

  private removeTreeNode(path: readonly ('left' | 'right' | 'condition')[]): void {
    if (!this.root) return;
    const root = this.removeAtPath(this.root, path);
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        ...(root ? { root } : {}),
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  }

  private nodeAtPath(
    node: SoqlWhereNode,
    path: readonly ('left' | 'right' | 'condition')[]
  ): SoqlWhereNode | undefined {
    if (path.length === 0) return node;
    const [segment, ...rest] = path;
    if (segment === 'condition' && (node.kind === 'nested' || node.kind === 'not')) {
      return this.nodeAtPath(node.condition, rest);
    }
    if ((segment === 'left' || segment === 'right') && node.kind === 'andOr') {
      return this.nodeAtPath(node[segment], rest);
    }
    return undefined;
  }

  private replaceAtPath(
    node: SoqlWhereNode,
    path: readonly ('left' | 'right' | 'condition')[],
    replacement: SoqlWhereNode
  ): SoqlWhereNode {
    if (path.length === 0) return replacement;
    const [segment, ...rest] = path;
    if (segment === 'condition' && (node.kind === 'nested' || node.kind === 'not')) {
      return { ...node, condition: this.replaceAtPath(node.condition, rest, replacement) };
    }
    if (segment === 'left' && node.kind === 'andOr') {
      return { ...node, left: this.replaceAtPath(node.left, rest, replacement) };
    }
    if (segment === 'right' && node.kind === 'andOr') {
      return { ...node, right: this.replaceAtPath(node.right, rest, replacement) };
    }
    return node;
  }

  private removeAtPath(
    node: SoqlWhereNode,
    path: readonly ('left' | 'right' | 'condition')[]
  ): SoqlWhereNode | undefined {
    if (path.length === 0) return undefined;
    const [segment, ...rest] = path;
    if (segment === 'condition' && (node.kind === 'nested' || node.kind === 'not')) {
      const condition = this.removeAtPath(node.condition, rest);
      return condition ? { ...node, condition } : undefined;
    }
    if (node.kind === 'andOr') {
      if (segment === 'left') {
        const left = this.removeAtPath(node.left, rest);
        return left ? { ...node, left } : node.right;
      }
      if (segment === 'right') {
        const right = this.removeAtPath(node.right, rest);
        return right ? { ...node, right } : node.left;
      }
    }
    return node;
  }

  private updateDraft(index: number, next: Partial<Draft>): void {
    this.cancelPendingInput();
    const draft = this.drafts.find(candidate => candidate.index === index);
    if (!draft) return;
    const updated = { ...draft, ...next };
    this.drafts = this.drafts.map(candidate => (candidate.index === index ? updated : candidate));
    const validation = this.validate(updated);
    const stage =
      validation._tag === 'Valid'
        ? 'validation-valid'
        : validation._tag === 'Invalid'
          ? 'validation-invalid'
          : 'validation-incomplete';
    this.dispatchEvent(
      new SoqlBuilderActionEvent({ _tag: 'WhereDraftDiagnostic', index, stage, valueLength: updated.value.length })
    );
    if (validation._tag === 'Valid') this.publish(index, validation.condition);
  }

  private changeField(index: number, event: Event): void {
    const select = event.currentTarget;
    if (hasStringValue(select)) this.updateDraft(index, { fieldName: select.value });
  }

  private changeOperator(index: number, event: Event): void {
    const select = event.currentTarget;
    if (hasStringValue(select) && isWhereOperatorValue(select.value)) {
      this.updateDraft(index, { operator: select.value });
    }
  }

  private changeValue(index: number, event: Event): void {
    const textfield = event.currentTarget;
    if (!hasStringValue(textfield)) return;
    this.cancelPendingInput();
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereDraftDiagnostic',
        index,
        stage: 'input-received',
        valueLength: textfield.value.length
      })
    );
    this.inputFiber = Effect.sleep('300 millis').pipe(
      Effect.andThen(Effect.sync(() => this.updateDraft(index, { value: textfield.value }))),
      Effect.runFork
    );
  }

  private publish(index: number, condition: SoqlWhereCondition['condition']): void {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereConditionUpserted',
        condition: { condition, index },
        ...(this.andOr === undefined ? {} : { andOr: this.andOr }),
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
  }

  private readonly addDraft = (): void => {
    const nextIndex = Math.max(-1, ...this.drafts.map(draft => draft.index)) + 1;
    this.drafts = [...this.drafts, blankDraft(nextIndex)];
  };

  private removeDraft(index: number): void {
    this.cancelPendingInput();
    const remaining = this.drafts.filter(draft => draft.index !== index);
    this.drafts = remaining;
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereConditionRemoved',
        index,
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
    void this.updateComplete.then(() =>
      this.removeButtons.item(Math.min(index, this.removeButtons.length - 1))?.focus()
    );
  }

  private readonly removeWhere = (): void => {
    if (this.scopeAddress)
      this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'WhereRemoved', scopeAddress: this.scopeAddress }));
  };

  private canChangeConjunction(): boolean {
    return this.drafts.length > 1 && this.drafts.every(draft => this.validate(draft)._tag === 'Valid');
  }

  private changeConjunction(andOr: 'AND' | 'OR'): void {
    if (this.canChangeConjunction())
      this.dispatchEvent(
        new SoqlBuilderActionEvent({
          _tag: 'WhereConjunctionChanged',
          andOr,
          ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
        })
      );
  }

  private cancelPendingInput(): void {
    if (this.inputFiber !== undefined) Effect.runFork(this.inputFiber.pipe(Fiber.interrupt));
    this.inputFiber = undefined;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-builder-where': SoqlWhereElement;
  }
}
