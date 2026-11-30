/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import { isError, isRecord, isString } from 'effect/Predicate';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';

const SOBJECTS_DIR = 'sobjects';
const STANDARDOBJECTS_DIR = 'standardObjects';

export const extractErrorMessage = (error: unknown): string => {
  if (isError(error)) return getMessageFromError(error);
  if (isRecord(error)) {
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
  const projectUri = yield* api.services.FsService.toUri(projectPath);
  const sobjectFolder = Utils.joinPath(
    projectUri,
    '.sfdx',
    'tools',
    SOBJECTS_DIR,
    ...(isSettingEnabled ? [] : [STANDARDOBJECTS_DIR])
  );
  const refreshSource = isSettingEnabled ? 'startup' : 'startupmin';

  if (yield* api.services.FsService.fileOrFolderExists(sobjectFolder)) return;

  yield* Effect.void.pipe(
    Effect.withSpan('sObjectRefreshNotification', { attributes: { type: refreshSource }, root: true })
  );
  yield* Effect.promise(() => vscode.commands.executeCommand('sf.internal.refreshsobjects', refreshSource)).pipe(
    Effect.tapDefect(cause => {
      const error = Cause.squash(cause);
      return Effect.failCause(cause).pipe(
        Effect.withSpan('initSObjectDefinitionsError', {
          attributes: {
            message: `Error: ${extractErrorMessage(error)} with sobjectRefreshStartup = ${isSettingEnabled}`
          },
          root: true
        }),
        Effect.exit,
        Effect.asVoid
      );
    })
  );
});
