/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { drawSelection, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { html, LitElement } from 'lit';
import { property } from 'lit/decorators.js';
import { SoqlBuilderActionEvent } from './soqlBuilderActionEvent.js';

const sourceEditorTheme = EditorView.theme({
  '&.cm-focused': {
    outline: '1px solid var(--vscode-focusBorder, #007fd4)',
    outlineOffset: '-1px'
  },
  '&.cm-focused .cm-cursor': {
    borderLeftColor: 'var(--vscode-editorCursor-foreground, #aeafad)'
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

  private editor: EditorView | undefined;

  private isSynchronizing = false;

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
          EditorView.updateListener.of(update => {
            if (update.docChanged && !this.isSynchronizing) {
              // The host applies this text to the canonical TextDocument, so the existing VS Code language client
              // emits the standard LSP didChange lifecycle event for the SOQL document URI and version.
              this.dispatchEvent(
                new SoqlBuilderActionEvent({ _tag: 'FullQueryTextApplied', text: update.state.doc.toString() })
              );
            }
          })
        ]
      })
    });
    this.editor.focus();
  }

  protected override updated(changed: Map<string, unknown>): void {
    if (changed.has('text')) this.replaceEditorText(this.text);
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
}
