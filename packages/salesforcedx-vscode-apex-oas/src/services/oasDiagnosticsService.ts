/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';

const makeService = Effect.gen(function* () {
  const collection = yield* Effect.sync(() => vscode.languages.createDiagnosticCollection('OAS Validations'));
  const replace = Effect.fn('ApexOas.Diagnostics.replace')(function* (
    uri: URI,
    diagnostics: readonly vscode.Diagnostic[]
  ) {
    yield* Effect.sync(() => {
      collection.clear();
      collection.set(URI.parse(uri.toString()), [...diagnostics]);
    });
  });
  return { replace };
});

export class OasDiagnosticsService extends Context.Service<OasDiagnosticsService, Effect.Success<typeof makeService>>()(
  'ApexOas/OasDiagnosticsService'
) {
  public static readonly layer = Layer.effect(OasDiagnosticsService, makeService);
}
