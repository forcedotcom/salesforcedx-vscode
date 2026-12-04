/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, LetterStartNameSchema } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';
import { EDITOR_VIEW_TYPE, OPEN_WITH_COMMAND } from '../constants';
import { nls } from '../messages';

const promptForFileName = Effect.fn('soqlFileCreate.promptForFileName')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt: nls.localize('soql_file_name_prompt'),
      validateInput: (value: string) => {
        const normalized = value.trim();
        if (!normalized) return nls.localize('soql_file_name_empty_error');
        if (!Schema.is(LetterStartNameSchema)(normalized)) return nls.localize('soql_file_name_format_error');
        return undefined;
      }
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));
});

export const soqlOpenNewTextEditor = Effect.fn('soql_open_new_text_editor')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());

  const fileName = yield* promptForFileName();

  const defaultUri = Utils.joinPath(workspaceInfo.uri, 'scripts', 'soql');
  const outputDir = yield* promptService.promptForOutputDir({
    defaultUri,
    description: nls.localize('soql_output_dir_default_description'),
    pickerPlaceHolder: nls.localize('soql_output_dir_prompt')
  });

  const fileUri = Utils.joinPath(outputDir, `${fileName}.soql`);
  yield* promptService.ensureMetadataOverwriteOrThrow({ uris: [fileUri] });

  yield* api.v2.services.FsService.use(service => service.safeWriteFile(fileUri, ''));
  yield* Effect.promise(() => vscode.commands.executeCommand(OPEN_WITH_COMMAND, fileUri, EDITOR_VIEW_TYPE));
});
