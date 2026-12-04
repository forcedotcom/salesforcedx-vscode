/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';

const openOneScriptAtATime = Effect.runSync(Semaphore.make(1)).withPermits(1);

export const createAnonymousApexScriptCommand = Effect.fn('ApexLog.Command.createAnonymousApexScript')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  const workspace = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());
  const scriptUri = Utils.joinPath(workspace.uri, 'scripts', 'apex', 'anonymous.apex');

  const scriptExistsOnDisk = yield* fsService.stat(scriptUri).pipe(
    Effect.as(true),
    Effect.catchTag('FsServiceError', error =>
      isFileNotFound(error.cause) ? Effect.succeed(false) : Effect.fail(error)
    )
  );

  if (!scriptExistsOnDisk && !hasUnsavedEdits(scriptUri)) {
    yield* fsService.safeWriteFile(scriptUri, "System.debug('hello, world');\n");
  }

  yield* fsService.showTextDocument(scriptUri);
}, openOneScriptAtATime);

const isFileNotFound = (cause: Error) =>
  cause instanceof vscode.FileSystemError && (cause.code === 'FileNotFound' || cause.code === 'ENOENT');

const hasUnsavedEdits = (scriptUri: URI) =>
  vscode.workspace.textDocuments.some(document => document.isDirty && document.uri.toString() === scriptUri.toString());
