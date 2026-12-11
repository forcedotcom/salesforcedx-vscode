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
import * as Option from 'effect/Option';
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as path from 'node:path';
import * as vscode from 'vscode';
import * as which from 'which';
import { nls } from '../../messages';
import { workspaceService } from './workspaceService';

/**
 * Get the absolute path to LWC Test runner executable, installed in a SFDX Project.
 * @param cwd path to the workspace folder
 * @returns path to LWC Test runner
 */
export const getLwcTestRunnerExecutable: (
  cwd: string
) => Effect.Effect<
  Option.Option<string>,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError,
  Declarationsalesforcevscodeservicesv2.FsService | ExtensionProviderService
> = Effect.fn('getLwcTestRunnerExecutable')(function* (cwd: string) {
  const workspaceType = workspaceService.getCurrentWorkspaceType();
  const isSFDX = workspaceService.isSFDXWorkspace(workspaceType);

  if (!isSFDX && !workspaceService.isCoreWorkspace(workspaceType)) {
    yield* Effect.void.pipe(
      Effect.withSpan('exception', {
        attributes: {
          name: 'lwc_test_no_lwc_testrunner_found',
          message: 'Unsupported workspace'
        }
      })
    );
    return Option.none<string>();
  }

  const executablePath = isSFDX ? path.join(cwd, 'node_modules', '.bin', 'lwc-jest') : which.sync('lwc-test');
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const exists = yield* api.v2.services.FsService.use(service => service.fileOrFolderExists(executablePath));

  if (exists) {
    return Option.some(executablePath);
  }

  const errorKey = isSFDX ? 'lwc_test_no_lwc_jest_found' : 'lwc_test_no_lwc_testrunner_found';
  const errorMessage = nls.localize(isSFDX ? 'no_lwc_jest_found_text' : 'no_lwc_testrunner_found_text');
  void vscode.window.showErrorMessage(errorMessage);
  yield* Effect.void.pipe(Effect.withSpan('exception', { attributes: { name: errorKey, message: errorMessage } }));
  return Option.none<string>();
});
