/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { isError, isObject, isString } from 'effect/Predicate';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';

const SOBJECTS_DIR = 'sobjects';
const STANDARDOBJECTS_DIR = 'standardObjects';

export const extractErrorMessage = (error: unknown): string => {
  if (isError(error)) return getMessageFromError(error);
  if (isObject(error)) {
    if ('error' in error && isError(error.error)) return getMessageFromError(error.error);
    if ('message' in error && isString(error.message)) return error.message;
  }
  return String(error);
};

export const initSObjectDefinitions = Effect.fn('initSObjectDefinitions')(function* (
  projectPath: string,
  isSettingEnabled: boolean
) {
  if (!projectPath) return;

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const projectUri = yield* api.v2.services.FsService.use(fs => fs.toUri(projectPath));
  const sobjectFolder = Utils.joinPath(
    projectUri,
    '.sfdx',
    'tools',
    SOBJECTS_DIR,
    ...(isSettingEnabled ? [] : [STANDARDOBJECTS_DIR])
  );
  const refreshSource = isSettingEnabled ? 'startup' : 'startupmin';

  if (yield* api.v2.services.FsService.use(fs => fs.fileOrFolderExists(sobjectFolder))) return;

  yield* Effect.void.pipe(
    Effect.withSpan('sObjectRefreshNotification', { attributes: { type: refreshSource }, root: true })
  );
  yield* Effect.promise(() => vscode.commands.executeCommand('sf.internal.refreshsobjects', refreshSource)).pipe(
    Effect.tapDefect(defect =>
      Effect.logError('initSObjectDefinitions failed', {
        message: extractErrorMessage(defect),
        sobjectRefreshStartup: isSettingEnabled
      }).pipe(
        Effect.andThen(Effect.die(defect)),
        Effect.withSpan('initSObjectDefinitionsError', {
          attributes: {
            message: `Error: ${extractErrorMessage(defect)} with sobjectRefreshStartup = ${isSettingEnabled}`
          },
          root: true
        }),
        // Capture the failed span so tapDefect can preserve the original command defect.
        Effect.exit,
        Effect.asVoid
      )
    )
  );
});
