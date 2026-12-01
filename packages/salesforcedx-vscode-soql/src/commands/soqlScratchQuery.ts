/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getServicesApi } from '@salesforce/effect-ext-utils';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { BUILDER_VIEW_TYPE, OPEN_WITH_COMMAND } from '../constants';
import { nls } from '../messages';

class ScratchQueryCreationError extends Data.TaggedError('ScratchQueryCreationError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const queryCreationError = (uri: URI, cause?: unknown) =>
  new ScratchQueryCreationError({ message: nls.localize('soql_scratch_query_create_error', uri.path), cause });

const openOneQueryAtATime = Effect.runSync(Effect.makeSemaphore(1)).withPermits(1);

const createQueryFile = Effect.fn('soqlScratchQuery.createQueryFile')(function* (uri: URI) {
  const edit = new vscode.WorkspaceEdit();
  edit.createFile(uri, { ignoreIfExists: true });
  yield* Effect.tryPromise({
    try: () => vscode.workspace.applyEdit(edit),
    catch: cause => queryCreationError(uri, cause)
  }).pipe(Effect.filterOrFail(Boolean, () => queryCreationError(uri)));
});

export const soqlOpenScratchQuery = Effect.fn('soql_open_scratch_query')(function* () {
  const { services } = yield* getServicesApi;
  const fsService = yield* services.FsService;
  const workspace = yield* services.WorkspaceService.getWorkspaceInfoOrThrow();
  const uri = Utils.joinPath(workspace.uri, 'scripts', 'soql', 'query.soql');
  const hasUnsavedEdits = vscode.workspace.textDocuments.some(
    document => document.isDirty && document.uri.toString() === uri.toString()
  );
  if (!hasUnsavedEdits) {
    const exists = yield* fsService.stat(uri).pipe(
      Effect.filterOrFail(
        stat => !(stat.type & vscode.FileType.Directory),
        () => queryCreationError(uri)
      ),
      Effect.as(true),
      Effect.catchTag('FsServiceError', error => {
        const { cause } = error;
        return cause instanceof vscode.FileSystemError && (cause.code === 'FileNotFound' || cause.code === 'ENOENT')
          ? Effect.succeed(false)
          : Effect.fail(error);
      })
    );
    if (!exists) yield* createQueryFile(uri);
  }
  yield* Effect.tryPromise(() => vscode.commands.executeCommand(OPEN_WITH_COMMAND, uri, BUILDER_VIEW_TYPE));
}, openOneQueryAtATime);
