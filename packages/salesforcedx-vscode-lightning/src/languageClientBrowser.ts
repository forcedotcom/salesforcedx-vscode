/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { LanguageClient, type LanguageClientOptions } from 'vscode-languageclient/browser';
import { nls } from './messages';

export const createBrowserClient = Effect.fn('aura:createBrowserClient')(function* (
  serverPath: string,
  options: LanguageClientOptions
) {
  const worker = yield* Effect.acquireRelease(
    Effect.try(() => new Worker(serverPath)),
    acquired => Effect.sync(() => acquired.terminate())
  );
  return yield* Effect.acquireRelease(
    Effect.try(() => new LanguageClient('auraLanguageServer', nls.localize('client_name'), options, worker)),
    client => Effect.promise(() => client.dispose())
  );
});
