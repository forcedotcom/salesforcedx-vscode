/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlScopeAddress } from '../domain.js';
import { history, historyKeymap } from '@codemirror/commands';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { scopeAddressAtOffset, type ScopeSpan } from '@salesforce/soql-model';
import { html, LitElement } from 'lit';
import { property } from 'lit/decorators.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

const setScopeHighlight = StateEffect.define<DecorationSet>();
const scopeHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (decorations, transaction) =>
    transaction.effects.find(effect => effect.is(setScopeHighlight))?.value ?? decorations.map(transaction.changes),
  provide: field => EditorView.decorations.from(field)
});

const sourceEditorTheme = EditorView.theme({
  '&.cm-focused': {
    outline: '1px solid var(--vscode-focusBorder, #007fd4)',
    outlineOffset: '-1px'
  },
  '&.cm-focused .cm-cursor': {
    borderLeftColor: 'var(--vscode-editorCursor-foreground, #aeafad)'
  },
  '.cm-scope-highlight': {
    background: 'var(--vscode-editor-findMatchHighlightBackground, rgba(234, 92, 0, 0.33))',
    outline: '1px solid var(--vscode-focusBorder, transparent)'
  }
});

export type SoqlSourceEditorLabels = {
  readonly source: string;
};

/** Full-query CodeMirror editor synchronized directly with the canonical SOQL document. */
export class SoqlSourceEditorElement extends LitElement {
  @property({ attribute: false })
  public accessor labels!: SoqlSourceEditorLabels;

  @property({ type: String })
  public accessor text = '';

  @property({ attribute: false })
  public accessor spans: readonly ScopeSpan[] = [];

  @property({ attribute: false })
  public accessor focusedAddress: SoqlScopeAddress | undefined;

  private editor: EditorView | undefined;

  private isSynchronizing = false;

  private focusedAddressKey: string | undefined;

  public override createRenderRoot(): this {
    return this;
  }

  protected override firstUpdated(): void {
    const parent = this.querySelector<HTMLElement>('[data-testid="soql-source-editor"]');
    if (parent === null) return;
    this.editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: this.text,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          keymap.of(historyKeymap),
          EditorView.lineWrapping,
          sourceEditorTheme,
          scopeHighlight,
          EditorView.updateListener.of(update => {
            if (update.docChanged && !this.isSynchronizing) {
              // The host applies this text to the canonical TextDocument, so the existing VS Code language client
              // emits the standard LSP didChange lifecycle event for the SOQL document URI and version.
              this.dispatchEvent(
                new SoqlBuilderActionEvent({ _tag: 'FullQueryTextApplied', text: update.state.doc.toString() })
              );
            }
            if (update.selectionSet && !this.isSynchronizing) this.focusScopeAtOffset(update.state.selection.main.head);
          })
        ]
      })
    });
    this.editor.focus();
    this.focusedAddressKey = this.focusedAddress === undefined ? undefined : JSON.stringify(this.focusedAddress);
    this.updateScopeHighlight();
  }

  protected override updated(changed: Map<string, unknown>): void {
    if (changed.has('text')) this.replaceEditorText(this.text);
    if (changed.has('spans') || changed.has('focusedAddress')) {
      this.focusedAddressKey = this.focusedAddress === undefined ? undefined : JSON.stringify(this.focusedAddress);
      this.updateScopeHighlight();
    }
  }

  public override disconnectedCallback(): void {
    this.editor?.destroy();
    this.editor = undefined;
    super.disconnectedCallback();
  }

  protected override render() {
    return html`<section class="source-editor" aria-label=${this.labels.source}>
      <div class="source-editor-title">${this.labels.source}</div>
      <div data-testid="soql-source-editor"></div>
    </section>`;
  }

  private replaceEditorText(text: string): void {
    const editor = this.editor;
    if (editor === undefined || editor.state.doc.toString() === text) return;
    this.isSynchronizing = true;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
    this.isSynchronizing = false;
  }

  private updateScopeHighlight(): void {
    const editor = this.editor;
    if (editor === undefined) return;
    const scope =
      this.focusedAddress === undefined
        ? undefined
        : this.spans
            .filter(span => JSON.stringify(span.address) === JSON.stringify(this.focusedAddress))
            .toSorted((left, right) => left.range.end - left.range.start - (right.range.end - right.range.start))[0];
    const decorations =
      scope === undefined
        ? Decoration.none
        : Decoration.set([
            Decoration.mark({ class: 'cm-scope-highlight' }).range(
              Math.max(0, scope.range.start),
              Math.min(editor.state.doc.length, scope.range.end)
            )
          ]);
    editor.dispatch({ effects: setScopeHighlight.of(decorations) });
  }

  private focusScopeAtOffset(offset: number): void {
    const address = this.queryAddressAtSelectKeyword(offset) ?? scopeAddressAtOffset(this.spans, offset);
    const key = address === undefined ? undefined : JSON.stringify(address);
    if (key === this.focusedAddressKey) return;
    this.focusedAddressKey = key;
    this.dispatchEvent(
      new SoqlBuilderActionEvent(
        address === undefined ? { _tag: 'ScopeFocusCleared' } : { _tag: 'ScopeFocused', address }
      )
    );
  }

  /** Selecting a SELECT keyword focuses its owning query, while its expressions retain their narrower scopes. */
  private queryAddressAtSelectKeyword(offset: number): SoqlScopeAddress | undefined {
    const selectSpan = this.spans.find(span => {
      const last = span.address.at(-1);
      return (
        last !== undefined &&
        'clause' in last &&
        last.clause === 'select' &&
        offset >= span.range.start &&
        offset < span.range.start + 'SELECT'.length &&
        this.text.slice(span.range.start, span.range.start + 'SELECT'.length).toLocaleUpperCase() === 'SELECT'
      );
    });
    return selectSpan?.address.slice(0, -1);
  }
}
