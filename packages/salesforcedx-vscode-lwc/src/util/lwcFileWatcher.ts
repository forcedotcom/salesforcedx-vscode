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
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { workspace } from 'vscode';
import type { URI } from 'vscode-uri';

/**
 * Watch for newly created LWC files and auto-open them to trigger delayed initialization.
 * Handles files downloaded from org browser after the server starts —
 * opening syncs them via onDidOpen, which triggers delayed initialization.
 */
export const startLwcFileWatcher: () => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError,
  Declarationsalesforcevscodeservicesv2.FileChangePubSub | ExtensionProviderService
> = Effect.fn('lwc.watchFileCreates')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fileChangePubSub = yield* api.v2.services.FileChangePubSub;

  yield* Stream.fromPubSub(fileChangePubSub).pipe(
    Stream.filter(e => e.type === 'create'),
    Stream.map(e => e.uri),
    Stream.filter(
      (uri: URI) =>
        uri.path.includes('/lwc/') && ['.js', '.ts', '.html', 'js-meta.xml'].some(ext => uri.path.endsWith(ext))
    ),
    Stream.runForEach(uri =>
      Effect.tryPromise(() => workspace.openTextDocument(uri)).pipe(Effect.orElseSucceed(() => undefined))
    )
  );
});
