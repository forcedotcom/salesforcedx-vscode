/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ComponentSet } from '@salesforce/source-deploy-retrieve';
import { MetadataDeployError } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { unknownToErrorCause } from './shared.js';

/** Request deploy cancellation without interrupting polling; return the server's actual outcome. */
export const pollDeploy = Effect.fn('MetadataDeployService.pollDeploy')(
  (startDeploy: () => ReturnType<ComponentSet['deploy']>, options: vscode.ProgressOptions) =>
    Effect.tryPromise({
      try: () =>
        vscode.window.withProgress(options, async (_progress, token) => {
          const operation = await startDeploy();
          // Only request server cancellation. Polling owns the actual outcome, even if cancel never settles.
          const requestCancellation = () => {
            operation.cancel().catch(() => undefined);
          };
          const cancellation = token.onCancellationRequested(requestCancellation);
          if (token.isCancellationRequested) requestCancellation();
          return operation.pollStatus().finally(() => cancellation.dispose());
        }),
      catch: cause =>
        new MetadataDeployError({ message: `Failed to deploy metadata: ${unknownToErrorCause(cause).message}`, cause })
    }).pipe(Effect.withSpan('deploy (API call)'))
);
