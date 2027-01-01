/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState, SoqlScopeAddress, SoqlWhereCondition, SoqlWhereNode } from '../domain.js';
import type { UiOperatorValue } from '@salesforce/soql-model';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import '@vscode-elements/elements/dist/vscode-single-select/index.js';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { property } from 'lit/decorators/property.js';
import { queryAll } from 'lit/decorators/query-all.js';
import { state } from 'lit/decorators/state.js';
import { repeat } from 'lit/directives/repeat.js';
import { selectedFirstOptions } from '../optionPresentation.js';
import {
  displayWhereValue,
  isWhereOperatorValue,
  operatorForCondition,
  validateWhereCondition,
  whereOperatorOptions,
  type WhereConditionValidation
} from '../wherePresentation.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';
import './soqlSearchSelectElement.js';

export type SoqlWhereLabels = {
  readonly add: string;
  readonly and: string;
  readonly field: string;
  readonly filter: string;
  readonly operator: string;
  readonly or: string;
  readonly remove: string;
  readonly removeFilter: string;
  readonly saveFilter: string;
  readonly value: string;
};

type Draft = {
  readonly closeGroups: string;
  readonly fieldName: string;
  readonly index: number;
  readonly negated: boolean;
  readonly openGroups: string;
  readonly operator: UiOperatorValue;
  readonly connector: 'AND' | 'OR' | undefined;
  readonly value: string;
};

type WhereOperator = 'AND' | 'OR';
type WhereExpressionOperator = WhereOperator | 'NOT' | '(';

const precedence = (operator: WhereOperator): number => (operator === 'AND' ? 2 : 1);

const isWhereOperator = (operator: WhereExpressionOperator | undefined): operator is WhereOperator =>
  operator === 'AND' || operator === 'OR';

const shouldReduceFor = (operator: WhereExpressionOperator | undefined, connector: WhereOperator): boolean =>
  operator !== '(' &&
  isNotUndefined(operator) &&
  (operator === 'NOT' || (isWhereOperator(operator) && precedence(operator) >= precedence(connector)));

const blankDraft = (index: number): Draft => ({
  closeGroups: '',
  fieldName: '',
  index,
  negated: false,
  openGroups: '',
  operator: 'EQ',
  connector: undefined,
  value: ''
});

const hasStringValue = (value: unknown): value is { readonly value: string } =>
  typeof value === 'object' && value !== null && 'value' in value && typeof value.value === 'string';

const draftForCondition = ({ condition, index }: SoqlWhereCondition): Draft => ({
  closeGroups: '',
  fieldName: condition.field.fieldName,
  index,
  negated: false,
  openGroups: '',
  operator: operatorForCondition(condition),
  connector: undefined,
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

  @state()
  private accessor isDirty = false;

  private inputFiber: Fiber.Fiber<void, never> | undefined;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    // Keep the form-associated VSCode controls in the builder form's tree.
    return this;
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (!this.isDirty && (changed.has('conditions') || changed.has('root'))) {
      this.cancelPendingInput();
      this.drafts = this.root
        ? this.draftsFromRoot(this.root)
        : this.withConnectors(this.conditions.map(draftForCondition));
    }
  }

  protected override updated(): void {
    // Adding describe metadata replaces the temporary parsed-field option. Reapply a value only when the nested
    // select differs from its draft. Reapplying on every editor update races a combobox option click and restores the
    // old field before the newly selected field can remain displayed.
    for (const select of this.selects) {
      const index = Number(select.dataset.index);
      const draft = this.drafts.find(candidate => candidate.index === index);
      const kind = select.dataset.whereSelect;
      if (!draft || (kind !== 'field' && kind !== 'operator')) continue;
      const value = kind === 'field' ? draft.fieldName : draft.operator;
      if (select.value === value) continue;
      void select.updateComplete.then(() => {
        const currentDraft = this.drafts.find(candidate => candidate.index === index);
        const currentValue = kind === 'field' ? currentDraft?.fieldName : currentDraft?.operator;
        if (currentValue === value && select.value !== value) select.value = value;
      });
    }
  }

  public override disconnectedCallback(): void {
    this.cancelPendingInput();
    super.disconnectedCallback();
  }

  protected override render() {
    const last = this.drafts.at(-1);
    const canAdd = isUndefined(last) || this.validate(last)._tag === 'Valid';
    return html`
      <fieldset class="where-editor" ?disabled=${this.isLoading} aria-label=${this.labels.filter}>
        <legend>${this.labels.filter}</legend>
        ${this.renderRemoveWhere()}
        ${repeat(
          this.drafts,
          draft => draft.index,
          (draft, index) =>
            html`${this.renderDraft(draft)}
            ${draft.connector
              ? html`<vscode-button type="button" secondary @click=${() => this.toggleConnector(index)}
                  >${draft.connector}</vscode-button
                >`
              : nothing}`
        )}
        ${this.isDirty
          ? html`<vscode-button type="button" ?disabled=${isUndefined(this.rootFromDrafts())} @click=${this.saveFilter}
              >${this.labels.saveFilter}</vscode-button
            >`
          : nothing}
        <vscode-button type="button" secondary ?disabled=${!canAdd} @click=${this.addDraft}
          >${this.labels.add}</vscode-button
        >
      </fieldset>
    `;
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
      <vscode-textfield
        class="where-grouping"
        aria-label="Open groups"
        placeholder="("
        .value=${draft.openGroups}
        @input=${(event: Event) => this.changeGrouping(draft.index, 'openGroups', event)}
        @change=${(event: Event) => this.changeGrouping(draft.index, 'openGroups', event)}
      ></vscode-textfield>
      <span class="grouping-preview" aria-hidden="true">${this.groupingMarkers(draft, 'open')}</span>
      <vscode-button
        class=${draft.negated ? 'where-negation-active' : nothing}
        type="button"
        secondary
        aria-pressed=${draft.negated ? 'true' : 'false'}
        @click=${() => this.toggleNegation(draft.index)}
        >NOT</vscode-button
      >
      <label
        >${this.labels.field}
        <soql-search-select
          data-index=${draft.index}
          data-where-select="field"
          .value=${draft.fieldName}
          label=${this.labels.field}
          .invalid=${isNotUndefined(criteriaError)}
          ?disabled=${this.isLoading}
          .options=${this.fieldOptions(draft.fieldName).map(field => ({
            label: field.name === field.label ? field.name : `${field.name} — ${field.label}`,
            value: field.name
          }))}
          @change=${(event: Event) => this.changeField(draft.index, event)}
        ></soql-search-select>
      </label>
      <label
        >${this.labels.operator}
        <vscode-single-select
          data-index=${draft.index}
          data-where-select="operator"
          .value=${draft.operator}
          label=${this.labels.operator}
          .invalid=${isNotUndefined(operatorError)}
          @change=${(event: Event) => this.changeOperator(draft.index, event)}
        >
          ${whereOperatorOptions.map(
            option => html`<vscode-option value=${option.value}>${option.displayValue}</vscode-option>`
          )}
        </vscode-single-select>
        ${isUndefined(operatorError)
          ? nothing
          : html`<span class="validation-error" role="alert">${operatorError}</span>`}
      </label>
      <label
        >${this.labels.value}
        <vscode-textfield
          class="where-value"
          .value=${draft.value}
          label=${this.labels.value}
          .invalid=${isNotUndefined(criteriaError)}
          @input=${(event: Event) => this.changeValue(draft.index, event)}
          @change=${(event: Event) => this.changeValue(draft.index, event)}
          @keyup=${(event: Event) => this.changeValue(draft.index, event)}
          @paste=${(event: Event) => this.changeValue(draft.index, event)}
        ></vscode-textfield>
        ${isUndefined(criteriaError)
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
      <vscode-textfield
        class="where-grouping"
        aria-label="Close groups"
        placeholder=")"
        .value=${draft.closeGroups}
        @input=${(event: Event) => this.changeGrouping(draft.index, 'closeGroups', event)}
        @change=${(event: Event) => this.changeGrouping(draft.index, 'closeGroups', event)}
      ></vscode-textfield>
      <span class="grouping-preview" aria-hidden="true">${this.groupingMarkers(draft, 'close')}</span>
    </div>`;
  }

  private validate(draft: Draft): WhereConditionValidation {
    return validateWhereCondition(this.fields, draft.fieldName, draft.operator, draft.value);
  }

  private fieldOptions(
    selectedFieldName: string
  ): readonly Pick<SoqlBuilderState['metadata']['fields'][number], 'label' | 'name'>[] {
    return selectedFirstOptions(
      selectedFieldName ? [selectedFieldName] : [],
      this.fields.filter(field => field.filterable)
    );
  }

  private publishRoot(root: SoqlWhereNode | undefined): void {
    this.dispatchEvent(
      new SoqlBuilderActionEvent({
        _tag: 'WhereRootChanged',
        ...(root ? { root } : {}),
        ...(this.scopeAddress ? { scopeAddress: this.scopeAddress } : {})
      })
    );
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
    this.isDirty = true;
  }

  private changeField(index: number, event: Event): void {
    const select = event.currentTarget;
    if (hasStringValue(select)) {
      this.updateDraft(index, { fieldName: select.value });
    }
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

  private readonly addDraft = (): void => {
    const nextIndex = Math.max(-1, ...this.drafts.map(draft => draft.index)) + 1;
    this.drafts = this.drafts.map((draft, index) =>
      index === this.drafts.length - 1 ? { ...draft, connector: 'AND' } : draft
    );
    this.drafts = [...this.drafts, blankDraft(nextIndex)];
    this.isDirty = true;
  };

  private removeDraft(index: number): void {
    this.cancelPendingInput();
    const remaining = this.withConnectors(this.drafts.filter(draft => draft.index !== index));
    this.drafts = remaining;
    this.isDirty = true;
    void this.updateComplete.then(() =>
      this.removeButtons.item(Math.min(index, this.removeButtons.length - 1))?.focus()
    );
  }

  private readonly removeWhere = (): void => {
    if (this.scopeAddress)
      this.dispatchEvent(new SoqlBuilderActionEvent({ _tag: 'WhereRemoved', scopeAddress: this.scopeAddress }));
  };

  private withConnectors(drafts: readonly Draft[]): readonly Draft[] {
    return drafts.map((draft, index) => ({
      ...draft,
      connector: index === drafts.length - 1 ? undefined : (draft.connector ?? this.andOr ?? 'AND')
    }));
  }

  private changeGrouping(index: number, groupingProperty: 'openGroups' | 'closeGroups', event: Event): void {
    const input = event.currentTarget;
    if (!hasStringValue(input)) return;
    const value = input.value.replace(groupingProperty === 'openGroups' ? /[^(]/gu : /[^)]/gu, '');
    this.updateDraft(index, { [groupingProperty]: value });
  }

  private toggleNegation(index: number): void {
    const draft = this.drafts.find(candidate => candidate.index === index);
    if (draft) this.updateDraft(index, { negated: !draft.negated });
  }

  private toggleConnector(index: number): void {
    const draft = this.drafts[index];
    if (!draft?.connector) return;
    this.drafts = this.drafts.map((candidate, candidateIndex) =>
      candidateIndex === index ? { ...candidate, connector: candidate.connector === 'AND' ? 'OR' : 'AND' } : candidate
    );
    this.isDirty = true;
  }

  private readonly saveFilter = (): void => {
    this.publishRoot(this.rootFromDrafts());
    this.isDirty = false;
  };

  private rootFromDrafts(): SoqlWhereNode | undefined {
    const operands: SoqlWhereNode[] = [];
    const operators: WhereExpressionOperator[] = [];
    const reduce = (): boolean => {
      const operator = operators.pop();
      if (operator === 'NOT') {
        const condition = operands.pop();
        if (!condition) return false;
        operands.push({ kind: 'not', condition });
        return true;
      }
      const right = operands.pop();
      const left = operands.pop();
      if ((operator !== 'AND' && operator !== 'OR') || !left || !right) return false;
      const nestMixed = (condition: SoqlWhereNode): SoqlWhereNode =>
        condition.kind === 'andOr' && condition.andOr !== operator ? { kind: 'nested', condition } : condition;
      operands.push({ kind: 'andOr', andOr: operator, left: nestMixed(left), right: nestMixed(right) });
      return true;
    };
    for (const draft of this.drafts) {
      const validation = this.validate(draft);
      if (validation._tag !== 'Valid') return undefined;
      if (draft.negated) operators.push('NOT');
      for (let count = draft.openGroups.length; count > 0; count -= 1) operators.push('(');
      const leaf: SoqlWhereNode = validation.condition.compareValue
        ? { ...validation.condition, kind: 'fieldCompare' }
        : {
            ...validation.condition,
            kind: draft.operator === 'INCLUDES' || draft.operator === 'EXCLUDES' ? 'includes' : 'inList'
          };
      operands.push(leaf);
      for (let count = draft.closeGroups.length; count > 0; count -= 1) {
        while (operators.at(-1) !== '(') if (!reduce()) return undefined;
        operators.pop();
        const grouped = operands.pop();
        if (!grouped) return undefined;
        operands.push({ kind: 'nested', condition: grouped });
        if (operators.at(-1) === 'NOT' && !reduce()) return undefined;
      }
      if (draft.connector) {
        while (shouldReduceFor(operators.at(-1), draft.connector)) {
          if (!reduce()) return undefined;
        }
        operators.push(draft.connector);
      }
    }
    while (operators.length > 0) if (!reduce()) return undefined;
    return operands.length === 1 ? operands[0] : undefined;
  }

  private groupingMarkers(draft: Draft, side: 'open' | 'close') {
    const index = this.drafts.findIndex(candidate => candidate.index === draft.index);
    const depthBefore = this.drafts
      .slice(0, index)
      .reduce((depth, candidate) => depth + candidate.openGroups.length - candidate.closeGroups.length, 0);
    const count = side === 'open' ? draft.openGroups.length : draft.closeGroups.length;
    const start = side === 'open' ? depthBefore : depthBefore + draft.openGroups.length - 1;
    const character = side === 'open' ? '(' : ')';
    return Array.from({ length: count }, (_, offset) => {
      const level = side === 'open' ? start + offset : start - offset;
      return html`<span class=${`grouping-level-${Math.abs(level) % 4}`}>${character}</span>`;
    });
  }

  private draftsFromRoot(root: SoqlWhereNode): readonly Draft[] {
    const drafts: Draft[] = [];
    const append = (node: SoqlWhereNode, openGroups = '', closeGroups = '', negated = false): void => {
      if (node.kind === 'andOr') {
        append(node.left, openGroups, '', negated);
        const last = drafts.at(-1);
        if (last) drafts[drafts.length - 1] = { ...last, connector: node.andOr };
        append(node.right, '', closeGroups, false);
        return;
      }
      if (node.kind === 'nested') return append(node.condition, `${openGroups}(`, `)${closeGroups}`, negated);
      if (node.kind === 'not') return append(node.condition, openGroups, closeGroups, !negated);
      if (node.kind !== 'fieldCompare' && node.kind !== 'includes' && node.kind !== 'inList') return;
      const condition: SoqlWhereCondition = { condition: node, index: drafts.length };
      drafts.push({ ...draftForCondition(condition), closeGroups, negated, openGroups });
    };
    append(root);
    return this.withConnectors(drafts);
  }

  private cancelPendingInput(): void {
    if (isNotUndefined(this.inputFiber)) Effect.runFork(this.inputFiber.pipe(Fiber.interrupt));
    this.inputFiber = undefined;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'soql-builder-where': SoqlWhereElement;
  }
}
