/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils';
import {
  TextDocumentEdit as TDE,
  type ApplyWorkspaceEditParams,
  type ApplyWorkspaceEditResult,
  type TextDocumentEdit
} from 'vscode-languageserver-protocol';
import { URI } from 'vscode-uri';

export type WriteFile = (uri: URI, content: string) => Promise<void>;

const isTextDocumentEdit = (change: unknown): change is TextDocumentEdit => TDE.is(change);

/**
 * Apply workspace edit by writing each changed document without opening an editor.
 * Handles documentChanges: CreateFile + TextDocumentEdit
 * as produced by LspFileSystemAccessor.updateFileContent.
 */
export const handleApplyEditWithFs =
  (writeFile: WriteFile) =>
  async (params: ApplyWorkspaceEditParams): Promise<ApplyWorkspaceEditResult> => {
    const edit = params.edit;
    const documentChanges = edit.documentChanges;
    if (!documentChanges || documentChanges.length === 0) {
      return { applied: true };
    }

    return documentChanges
      .reduce(async (previous, change) => {
        await previous;
        if (isTextDocumentEdit(change)) {
          const uriStr = change.textDocument.uri;
          const edits = change.edits;
          if (edits.length === 0) return;
          // Server sends a single insert at (0,0) with full content for create/write
          const content = edits.map(e => e.newText).join('');
          await writeFile(URI.parse(uriStr), content);
        }
      }, Promise.resolve())
      .then(
        () => ({ applied: true }),
        (error: unknown) => ({ applied: false, failureReason: getMessageFromError(error) })
      );
  };
