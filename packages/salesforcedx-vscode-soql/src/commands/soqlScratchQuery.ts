/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getServicesApi } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';
import { BUILDER_VIEW_TYPE, OPEN_WITH_COMMAND } from '../constants';

const openOneQueryAtATime = Effect.runSync(Semaphore.make(1)).withPermits(1);

export const soqlOpenScratchQuery = Effect.fn('soql_open_scratch_query')(function* () {
  const {
    v2: { services }
  } = yield* getServicesApi;
  const fsService = yield* services.FsService;
  const workspace = yield* services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());
  const uri = Utils.joinPath(workspace.uri, 'scripts', 'soql', 'query.soql');
  const hasUnsavedEdits = vscode.workspace.textDocuments.some(
    document => document.isDirty && document.uri.toString() === uri.toString()
  );
  if (!hasUnsavedEdits) {
    if (!(yield* fsService.fileOrFolderExists(uri))) yield* fsService.safeWriteFile(uri, '');
  }
  yield* Effect.tryPromise(() => vscode.commands.executeCommand(OPEN_WITH_COMMAND, uri, BUILDER_VIEW_TYPE));
}, openOneQueryAtATime);
