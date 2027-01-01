/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { isUndefined } from 'effect/Predicate';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE } from '../constants';

export const configureCoverage = Effect.fn('ApexTesting.configureCoverage')(function* (storage: URI) {
  if (vscode.env.uiKind !== vscode.UIKind.Web || vscode.env.appName !== 'Web Console') return;

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const preference = vscode.workspace
    .getConfiguration(APEX_TESTING_SECTION)
    .inspect<boolean>(RETRIEVE_TEST_CODE_COVERAGE);
  const explicit = preference?.workspaceFolderValue ?? preference?.workspaceValue ?? preference?.globalValue;
  if (isUndefined(explicit)) {
    yield* api.v2.services.SettingsService.use(settings =>
      settings.setValue(APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE, true, vscode.ConfigurationTarget.Workspace)
    ).pipe(Effect.catch(error => Effect.logWarning('Unable to enable Apex test coverage', error)));
  }

  const fs = yield* api.v2.services.FsService;
  const uri = Utils.joinPath(storage, 'coverage-highlighting');
  const highlightingEnabled = yield* fs.readFile(uri).pipe(
    Effect.map(value => value !== 'false'),
    Effect.orElseSucceed(() => true)
  );
  return { highlightingEnabled, savePreference: (enabled: boolean) => fs.safeWriteFile(uri, String(enabled)) };
});
