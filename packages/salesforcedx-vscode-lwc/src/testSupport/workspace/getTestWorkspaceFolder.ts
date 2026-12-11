/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI } from 'vscode-uri';
import { nls } from '../../messages';

const reportMissingWorkspaceFolder = (cause?: unknown) => {
  const errorMessage = nls.localize('no_workspace_folder_found_for_test_text');
  return Effect.logError(errorMessage, { cause }).pipe(
    Effect.andThen(
      Effect.sync(() => {
        void vscode.window.showErrorMessage(errorMessage);
      })
    ),
    Effect.as(undefined),
    Effect.withSpan('exception', {
      attributes: {
        name: 'lwc_test_no_workspace_folder_found_for_test',
        message: errorMessage
      }
    })
  );
};

/**
 * If testUri is specified, returns the workspace folder containing the test if it exists.
 * Otherwise, return the first workspace folder if it exists.
 * @param testUri optional testUri
 */
export const getTestWorkspaceFolder: (
  testUri: URI | undefined
) => Effect.Effect<
  vscode.WorkspaceFolder | undefined,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError,
  Declarationsalesforcevscodeservicesv2.WorkspaceService | ExtensionProviderService
> = Effect.fn('getTestWorkspaceFolder')(
  function* (testUri: URI | undefined) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(testUri ?? workspaceInfo.uri);
    return yield* isNotUndefined(workspaceFolder) ? Effect.succeed(workspaceFolder) : reportMissingWorkspaceFolder();
  },
  Effect.catchTag('NoWorkspaceOpenError', reportMissingWorkspaceFolder)
);
