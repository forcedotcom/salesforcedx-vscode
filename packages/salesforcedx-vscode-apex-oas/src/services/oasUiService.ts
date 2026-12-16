/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';
import type { URI } from 'vscode-uri';
import { nls } from '../messages/nls';

const chooseExistingEsrAction = Effect.fn('ApexOas.Ui.chooseExistingEsrAction')(function* () {
  return yield* Effect.promise(() =>
    vscode.window.showWarningMessage(
      nls.localize('file_exists'),
      { modal: true },
      nls.localize('overwrite'),
      nls.localize('merge')
    )
  );
});

const openDiff = Effect.fn('ApexOas.Ui.openDiff')(function* (left: URI, right: URI, title: string) {
  yield* Effect.promise(() => vscode.commands.executeCommand('vscode.diff', left, right, title));
});

const withSteppedProgress =
  (title: string, location: vscode.ProgressLocation) =>
  <A, E, R>(body: (report: (message: string) => Effect.Effect<void>) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const prompt = yield* api.v2.services.PromptService;
      return yield* prompt.withProgressReporting(title, { location, cancellable: false })(progress =>
        body(message => Effect.sync(() => progress.report({ message })))
      );
    });

export class OasUiService extends Context.Service<
  OasUiService,
  {
    readonly chooseExistingEsrAction: typeof chooseExistingEsrAction;
    readonly openDiff: typeof openDiff;
    readonly withSteppedProgress: typeof withSteppedProgress;
  }
>()('ApexOas/OasUiService') {
  public static readonly layer = Layer.succeed(OasUiService, {
    chooseExistingEsrAction,
    openDiff,
    withSteppedProgress
  });
}
