/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { LanguageClient, TransportKind, type LanguageClientOptions } from 'vscode-languageclient/node';
import { nls } from './messages';

export const createNodeClient = (serverPath: string, options: LanguageClientOptions) =>
  Effect.acquireRelease(
    Effect.try(
      () =>
        new LanguageClient(
          'auraLanguageServer',
          nls.localize('client_name'),
          {
            run: { module: serverPath, transport: TransportKind.ipc },
            debug: {
              module: serverPath,
              transport: TransportKind.ipc,
              options: { execArgv: ['--nolazy', '--inspect=6020'] }
            }
          },
          options
        )
    ),
    client => Effect.promise(() => client.dispose())
  );
