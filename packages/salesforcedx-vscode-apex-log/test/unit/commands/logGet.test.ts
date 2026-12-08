/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ApexLogService,
  FsService,
  FsServiceError,
  NoTargetOrgConfiguredError,
  PromptService,
  UserCancellationError,
  WorkspaceService,
  type ApexLogListItem,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { logGetCommand } from '../../../src/commands/logGet';

vi.mock('vscode', async importOriginal => {
  const original = await importOriginal<typeof vscode>();
  return {
    ...original,
    ThemeIcon: class {},
    window: { ...original.window, createQuickPick: vi.fn() }
  };
});

const WORKSPACE = URI.parse('memfs:/project');
const LOGS = Utils.joinPath(WORKSPACE, '.sfdx', 'tools', 'debug', 'logs');
const DOWNLOADED_ID = '07L000000000001AAA';
const REMOTE_ID = '07L000000000002AAA';
const downloadedLogUri = Utils.joinPath(LOGS, `${DOWNLOADED_ID}.log`);
const anonymousFolder = Utils.joinPath(LOGS, 'execute-anonymous-2026-12-01T11-00-00');
const anonymousLogUri = Utils.joinPath(anonymousFolder, 'debug.log');
const orgLog = (Id: string, Operation: string, StartTime: string): ApexLogListItem => ({
  Id,
  LogLength: 100,
  Operation,
  StartTime,
  Status: 'Success'
});
const downloaded = orgLog(DOWNLOADED_ID, 'Downloaded log', '2026-12-01T10:00:00Z');
const remote = orgLog(REMOTE_ID, 'Org-only log', '2026-12-01T12:00:00Z');
const file = (uri: URI) => ({ uri, type: vscode.FileType.File });
const directory = (uri: URI) => ({ uri, type: vscode.FileType.Directory });

const servicesApi = {
  v2: { services: { ApexLogService, FsService, PromptService, WorkspaceService } }
} as unknown as SalesforceVSCodeServicesApiV2;

const makeTestPicker = () => {
  const accepted = new vscode.EventEmitter<void>();
  const hidden = new vscode.EventEmitter<void>();
  const buttonClicked = new vscode.EventEmitter<vscode.QuickInputButton>();
  const picker = {
    items: [] as readonly vscode.QuickPickItem[],
    activeItems: [] as readonly vscode.QuickPickItem[],
    selectedItems: [] as readonly vscode.QuickPickItem[],
    buttons: [] as readonly vscode.QuickInputButton[],
    busy: true,
    title: '',
    value: '',
    onDidAccept: accepted.event,
    onDidHide: hidden.event,
    onDidTriggerButton: buttonClicked.event,
    show: vi.fn(),
    dispose: vi.fn()
  };
  vi.mocked(vscode.window.createQuickPick).mockReturnValue(
    picker as unknown as ReturnType<typeof vscode.window.createQuickPick>
  );
  return {
    picker,
    accept: () => accepted.fire(),
    close: () => hidden.fire(),
    refresh: () => buttonClicked.fire(picker.buttons[0])
  };
};

const startCommand = (abort: AbortController) => {
  const view = makeTestPicker();
  const listLogs = vi.fn<ApexLogService['Service']['listLogs']>(() => Effect.succeed([]));
  const getLogBody = vi.fn(() => Effect.succeed('log body'));
  const readDirectoryWithTypes = vi.fn<FsService['Service']['readDirectoryWithTypes']>(() => Effect.succeed([]));
  const readFile = vi.fn(() => Effect.succeed('log body'));
  const isFile = vi.fn(() => Effect.succeed(true));
  const safeWriteFile = vi.fn(() => Effect.void);
  const showTextDocument = vi.fn(() => Effect.succeed({} as vscode.TextEditor));
  const run = () =>
    Effect.runPromiseExit(
      logGetCommand().pipe(
        Effect.provideService(ApexLogService, { listLogs, getLogBody } as unknown as ApexLogService['Service']),
        Effect.provideService(FsService, {
          readDirectoryWithTypes,
          readFile,
          isFile,
          safeWriteFile,
          showTextDocument
        } as unknown as FsService['Service']),
        Effect.provideService(PromptService, {
          considerUndefinedAsCancellation: <T>(value: T | undefined) =>
            value === undefined
              ? Effect.fail(new UserCancellationError({ message: 'User cancelled' }))
              : Effect.succeed(value)
        } as unknown as PromptService['Service']),
        Effect.provideService(WorkspaceService, {
          getWorkspaceInfoOrThrow: () => Effect.succeed({ uri: WORKSPACE })
        } as unknown as WorkspaceService['Service']),
        Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi) })
      ),
      { signal: abort.signal }
    );
  return {
    ...view,
    listLogs,
    getLogBody,
    readDirectoryWithTypes,
    readFile,
    isFile,
    safeWriteFile,
    showTextDocument,
    run
  };
};

describe('logGetCommand', () => {
  const abortControllers: AbortController[] = [];
  const setup = () => {
    const abort = new AbortController();
    abortControllers.push(abort);
    return startCommand(abort);
  };
  afterEach(() => abortControllers.splice(0).forEach(controller => controller.abort()));

  it('opens an empty picker for a missing logs folder, without reading any bodies', async () => {
    const command = setup();
    const cause = Object.assign(new Error('Not found'), { code: 'FileNotFound' });
    command.readDirectoryWithTypes.mockImplementation(() =>
      Effect.fail(
        new FsServiceError({ cause, message: cause.message, function: 'readDirectoryWithTypes', filePath: LOGS.path })
      )
    );

    const result = command.run();
    await vi.waitFor(() => expect(command.picker.title).toBe('No Apex debug logs found'));
    expect(command.listLogs).toHaveBeenCalledWith();
    expect(command.readFile).not.toHaveBeenCalled();
    expect(command.getLogBody).not.toHaveBeenCalled();
    command.close();
    expect(Exit.isFailure(await result)).toBe(true);
    expect(command.picker.dispose).toHaveBeenCalledOnce();
  });

  it('lists saved logs while the org loads, then merges and sorts without moving the highlighted log', async () => {
    const command = setup();
    const legacyLogUri = Utils.joinPath(LOGS, `${DOWNLOADED_ID.slice(0, 15)}.log`);
    const orgResponse = Effect.runSync(Deferred.make<readonly ApexLogListItem[]>());
    command.listLogs.mockImplementation(() => Deferred.await(orgResponse));
    command.readDirectoryWithTypes.mockImplementation(uri =>
      Effect.succeed(
        uri.toString() === LOGS.toString() ? [file(legacyLogUri), directory(anonymousFolder)] : [file(anonymousLogUri)]
      )
    );

    const result = command.run();
    await vi.waitFor(() => expect(command.picker.items).toHaveLength(2));
    expect(command.picker.busy).toBe(true);
    command.picker.activeItems = [command.picker.items[1]];
    command.picker.value = 'log';
    Effect.runSync(Deferred.succeed(orgResponse, [downloaded, remote]));
    await vi.waitFor(() =>
      expect(command.picker.items.map(item => item.label)).toEqual([
        '$(file-text) Unknown - Org-only log',
        '$(file-text) Anonymous Apex',
        '$(file-text) Unknown - Downloaded log'
      ])
    );
    expect(command.picker.value).toBe('log');
    expect(command.picker.items[2].description).toBe('Saved · 100 B');
    expect(command.picker.activeItems).toEqual([command.picker.items[2]]);
    expect(command.readFile).not.toHaveBeenCalled();
    expect(command.getLogBody).not.toHaveBeenCalled();
    command.accept();
    expect(await result).toEqual(Exit.void);
    expect(command.showTextDocument).toHaveBeenCalledWith(legacyLogUri);
    expect(command.getLogBody).not.toHaveBeenCalled();
  });

  it.each(['before listing', 'while the picker is open'] as const)(
    'downloads the org log if the saved file is deleted %s',
    async deleted => {
      const command = setup();
      command.listLogs.mockImplementation(() => Effect.succeed([downloaded]));
      command.readDirectoryWithTypes.mockImplementation(() =>
        Effect.succeed(deleted === 'before listing' ? [] : [file(downloadedLogUri)])
      );
      command.isFile.mockImplementation(() => Effect.succeed(false));

      const result = command.run();
      await vi.waitFor(() => {
        expect(command.picker.busy).toBe(false);
        expect(command.picker.items).toHaveLength(1);
      });
      expect(command.getLogBody).not.toHaveBeenCalled();
      command.picker.selectedItems = [command.picker.items[0]];
      command.accept();

      expect(await result).toEqual(Exit.void);
      expect(command.getLogBody).toHaveBeenCalledExactlyOnceWith(DOWNLOADED_ID);
      expect(command.safeWriteFile).toHaveBeenCalledExactlyOnceWith(downloadedLogUri, 'log body');
      expect(command.showTextDocument).toHaveBeenCalledExactlyOnceWith(downloadedLogUri);
    }
  );

  it('keeps saved logs selectable without an org and retries the metadata query', async () => {
    const command = setup();
    command.listLogs
      .mockImplementationOnce(() => Effect.fail(new NoTargetOrgConfiguredError({ message: 'No org' })))
      .mockImplementationOnce(() => Effect.succeed([remote]));
    command.readDirectoryWithTypes.mockImplementation(uri =>
      Effect.succeed(uri.toString() === LOGS.toString() ? [directory(anonymousFolder)] : [file(anonymousLogUri)])
    );

    const result = command.run();
    await vi.waitFor(() => {
      expect(command.picker.title).toBe('Connect an org to see its debug logs');
      expect(command.picker.items).toHaveLength(1);
    });
    command.refresh();
    await vi.waitFor(() => expect(command.picker.items).toHaveLength(2));
    command.picker.selectedItems = [command.picker.items[1]];
    command.accept();

    expect(await result).toEqual(Exit.void);
    expect(command.listLogs).toHaveBeenCalledTimes(2);
    expect(command.showTextDocument).toHaveBeenCalledExactlyOnceWith(anonymousLogUri);
    expect(command.getLogBody).not.toHaveBeenCalled();
    expect(command.readFile).not.toHaveBeenCalled();
  });
});
