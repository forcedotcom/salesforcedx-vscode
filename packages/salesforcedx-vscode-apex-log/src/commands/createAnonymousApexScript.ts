/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { isError } from 'effect/Predicate';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { CreateAnonymousApexScriptError } from '../errors/commandErrors';
import { nls } from '../messages';

const openOneScriptAtATime = Effect.runSync(Effect.makeSemaphore(1)).withPermits(1);

export const createAnonymousApexScriptCommand = Effect.fn('ApexLog.Command.createAnonymousApexScript')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.services.FsService;
  const workspace = yield* api.services.WorkspaceService.getWorkspaceInfoOrThrow();
  const scriptUri = Utils.joinPath(workspace.uri, 'scripts', 'apex', 'anonymous.apex');

  const scriptExistsOnDisk = yield* fsService.stat(scriptUri).pipe(
    Effect.as(true),
    Effect.catchTag('FsServiceError', error =>
      isFileNotFound(error.cause) ? Effect.succeed(false) : Effect.fail(error)
    )
  );

  if (!scriptExistsOnDisk && !hasUnsavedEdits(scriptUri)) {
    yield* createStarterScript(scriptUri);
  }

  yield* fsService.showTextDocument(scriptUri);
}, openOneScriptAtATime);

const isFileNotFound = (cause: Error) =>
  cause instanceof vscode.FileSystemError && (cause.code === 'FileNotFound' || cause.code === 'ENOENT');

const hasUnsavedEdits = (scriptUri: URI) =>
  vscode.workspace.textDocuments.some(document => document.isDirty && document.uri.toString() === scriptUri.toString());

const createStarterScript = Effect.fn('ApexLog.Command.createStarterScript')(function* (scriptUri: URI) {
  const edit = new vscode.WorkspaceEdit();
  edit.createFile(scriptUri, {
    ignoreIfExists: true,
    contents: new TextEncoder().encode("System.debug('hello, world');\n")
  });

  const scriptCreationError = (cause?: unknown) =>
    new CreateAnonymousApexScriptError({
      message: nls.localize('create_script_error', scriptUri.path),
      cause: isError(cause) ? cause : undefined
    });

  yield* Effect.tryPromise({
    try: () => vscode.workspace.applyEdit(edit),
    catch: scriptCreationError
  }).pipe(Effect.filterOrFail(Boolean, () => scriptCreationError()));
});
