/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import {
  FsService,
  OrgId,
  OrgMetadataCatalog,
  PromptService,
  UserCancellationError,
  WorkspaceService,
  type OrgMetadataCatalogComponentEntry,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { isNotUndefined } from 'effect/Predicate';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { DebugConfigurationProvider } from '../../../src/adapter/debugConfigurationProvider';
import { LAST_OPENED_LOG_FOLDER_KEY, LAST_OPENED_LOG_KEY } from '../../../src/debuggerConstants';
import { type buildAllServicesLayer, setAllServicesLayer } from '../../../src/services/extensionProvider';
import { LineBreakpointMetadataService } from '../../../src/services/lineBreakpointMetadataService';
import { disposeRuntime } from '../../../src/services/runtime';

describe('DebugConfigurationProvider log-file prompt', () => {
  const readFile = vi.fn();
  const getEntries = vi.fn();
  const ensure = vi.fn();
  const workspaceStateUpdate = vi.fn();
  const promptService = {
    considerEmptySelectionAsCancellation: <T>(selection: readonly T[] | undefined) =>
      Effect.succeed(selection).pipe(
        Effect.filterOrFail(
          (value): value is Arr.NonEmptyReadonlyArray<T> => isNotUndefined(value) && Arr.isReadonlyArrayNonEmpty(value),
          () => new UserCancellationError({ message: 'User cancelled' })
        )
      )
  };
  const extensionContext = {
    workspaceState: { update: workspaceStateUpdate }
  } as unknown as vscode.ExtensionContext;

  beforeEach(() => {
    readFile.mockReturnValue(Effect.succeed('64.0 APEX_CODE,FINEST\n12:00:00.0|USER_INFO|[EXTERNAL]|005'));
    workspaceStateUpdate.mockResolvedValue(undefined);
    getEntries.mockReturnValue(Effect.succeed([]));
    ensure.mockReturnValue(Effect.succeed([]));
    (vscode.window as unknown as { showOpenDialog: VitestMock }).showOpenDialog = vi.fn();
    (vscode.window.showErrorMessage as VitestMock).mockResolvedValue(undefined);
    setAllServicesLayer(
      Layer.mergeAll(
        Layer.succeed(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: {
              services: {
                FsService,
                OrgMetadataCatalog,
                PromptService,
                UserCancellationError,
                WorkspaceService
              }
            }
          } as unknown as SalesforceVSCodeServicesApiV2)
        } as unknown as ExtensionProviderService['Service']),
        Layer.succeed(OrgMetadataCatalog, { getEntries } as unknown as OrgMetadataCatalog['Service']),
        Layer.succeed(FsService, { readFile } as unknown as FsService['Service']),
        Layer.succeed(WorkspaceService, {
          getWorkspaceInfo: () => Effect.succeed({ isEmpty: true })
        } as unknown as WorkspaceService['Service']),
        Layer.succeed(PromptService, promptService as unknown as PromptService['Service']),
        Layer.succeed(LineBreakpointMetadataService, {
          ensure,
          refresh: () => Effect.succeed([])
        })
      ) as ReturnType<typeof buildAllServicesLayer>
    );
  });

  afterEach(disposeRuntime);

  it('reads and remembers the selected log file', async () => {
    const selectedLog = URI.file('/logs/selected.log');
    (vscode.window.showOpenDialog as VitestMock).mockResolvedValue([selectedLog]);

    const resolved = await new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
      name: 'Prompt for log',
      type: 'apex-replay',
      request: 'launch',
      logFile: '${command:AskForLogFileName}'
    });

    expect(resolved).toMatchObject({
      logFileContents: '64.0 APEX_CODE,FINEST\n12:00:00.0|USER_INFO|[EXTERNAL]|005',
      logFilePath: selectedLog.fsPath,
      logFileName: 'selected.log'
    });
    expect(resolved).not.toHaveProperty('logFile');
    expect(workspaceStateUpdate).toHaveBeenCalledWith(LAST_OPENED_LOG_KEY, selectedLog.fsPath);
    expect(workspaceStateUpdate).toHaveBeenCalledWith(LAST_OPENED_LOG_FOLDER_KEY, URI.file('/logs').fsPath);
  });

  it.each([
    { result: undefined, description: 'dismissed' },
    { result: [], description: 'empty' }
  ])('silently cancels when the log file selection is $description', async ({ result }) => {
    (vscode.window.showOpenDialog as VitestMock).mockResolvedValue(result);

    const resolved = await new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
      name: 'Prompt for log',
      type: 'apex-replay',
      request: 'launch',
      logFile: '${command:AskForLogFileName}'
    });

    expect(resolved).toBeUndefined();
    expect(readFile).not.toHaveBeenCalled();
    expect(workspaceStateUpdate).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it('attaches catalog source URIs from the selected log before returning the launch configuration', async () => {
    (vscode.window.showOpenDialog as VitestMock).mockResolvedValue([URI.file('/logs/selected.log')]);
    readFile.mockReturnValue(Effect.succeed('time|METHOD_ENTRY|[1]|01p|Remote.run()'));
    const entry: OrgMetadataCatalogComponentEntry = {
      kind: 'component',
      reference: { type: 'ApexClass', fullName: 'Remote' },
      orgId: Schema.decodeUnknownSync(OrgId)('00D000000000001'),
      observedAt: '2026-10-20T00:00:00.000Z',
      provenance: 'metadata-api',
      name: 'Remote',
      documentUri: URI.parse('sf-org-metadata:/orgs/00D000000000001/ApexClass/Remote.cls'),
      inOrg: true,
      inWorkspace: false
    };
    getEntries.mockReturnValue(Effect.succeed([entry]));

    const resolved = await new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
      name: 'Prompt for log',
      type: 'apex-replay',
      request: 'launch'
    });

    expect(getEntries).toHaveBeenCalledExactlyOnceWith([{ type: 'ApexClass', fullName: 'Remote' }]);
    expect(resolved?.sourceUriMapping).toEqual({ Remote: entry.documentUri.toString() });
    expect(resolved?.lineBreakpointInfo).toEqual([]);
  });

  it.each([Effect.succeed([]), Effect.die(new Error('Metadata unavailable'))])(
    'continues replay launch with empty breakpoint metadata',
    async metadata => {
      ensure.mockReturnValue(metadata);
      const resolved = await new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
        name: 'Replay without breakpoint information',
        type: 'apex-replay',
        request: 'launch',
        logFile: '/logs/selected.log'
      });

      expect(ensure).toHaveBeenCalledExactlyOnceWith([]);
      expect(resolved).toMatchObject({ lineBreakpointInfo: [], logFileName: 'selected.log' });
      expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    }
  );

  it('shows a single-line modal when a direct log path cannot be read', async () => {
    readFile.mockReturnValue(Effect.fail(new Error('File unavailable')));
    const resolved = await new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
      name: 'Replay unreadable log',
      type: 'apex-replay',
      request: 'launch',
      logFile: '/logs/selected.log'
    });

    expect(resolved).toBeUndefined();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      'Failed to read log file: File unavailable',
      {
        modal: true
      }
    );
  });

  it('does not recover or show a modal for Effect interruption', async () => {
    ensure.mockReturnValue(Effect.interrupt);
    await expect(
      new DebugConfigurationProvider(extensionContext).resolveDebugConfiguration(undefined, {
        name: 'Replay interrupted during breakpoint metadata lookup',
        type: 'apex-replay',
        request: 'launch',
        logFile: '/logs/selected.log'
      })
    ).rejects.toBeDefined();
    expect(readFile).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });
});
