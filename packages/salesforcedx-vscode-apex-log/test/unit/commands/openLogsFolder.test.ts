/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { FsService, WorkspaceService, type SalesforceVSCodeServicesApiV2 } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { openLogsFolderCommand } from '../../../src/commands/openLogsFolder';
import { OpenLogsFolderError } from '../../../src/errors/commandErrors';

vi.mock('../../../src/logs/logStorage', () => ({
  getDebugLogsDir: () => Effect.succeed(URI.file('/logs'))
}));

it.each([new Error('reveal failed'), 'reveal failed', { code: 'REVEAL_FAILED' }])(
  'preserves the reveal rejection cause: %s',
  async cause => {
    vi.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(cause);
    const api = { v2: { services: { FsService } } } as unknown as SalesforceVSCodeServicesApiV2;
    const error = await Effect.runPromise(
      openLogsFolderCommand().pipe(
        Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
        Effect.provideService(FsService, {
          createDirectory: () => Effect.void
        } as unknown as FsService['Service']),
        Effect.provideService(WorkspaceService, {} as WorkspaceService['Service']),
        Effect.flip
      )
    );

    expect(error).toBeInstanceOf(OpenLogsFolderError);
    if (error instanceof OpenLogsFolderError) expect(error.cause).toBe(cause);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('revealInExplorer', URI.file('/logs'));
  }
);
