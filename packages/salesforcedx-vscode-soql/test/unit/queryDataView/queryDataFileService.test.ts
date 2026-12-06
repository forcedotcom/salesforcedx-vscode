/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock } from 'vitest';
import {
  ChannelService,
  FsService,
  NotificationModeService,
  PromptService,
  WorkspaceService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { ProjectServiceLayer } from 'salesforcedx-vscode-services/src/core/projectService';
import { FsServiceLayer } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { PromptMessages } from 'salesforcedx-vscode-services/src/vscode/prompts/promptMessages';
import { PromptServiceLayer } from 'salesforcedx-vscode-services/src/vscode/prompts/promptService';
import { WorkspaceServiceLayer } from 'salesforcedx-vscode-services/src/vscode/workspaceService';
import { WebFileSystemProvider } from 'salesforcedx-vscode-services/src/virtualFsProvider/webFileSystemProvider';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { nls } from '../../../src/messages';
import { messages } from '../../../src/messages/i18n';
import { type FileFormat, saveQueryResults } from '../../../src/queryDataView/queryDataFileService';
import { QueryDataViewService } from '../../../src/queryDataView/queryDataViewService';

vi.mock('vscode', async importOriginal => {
  const api = await importOriginal<typeof vscode>();
  return { ...api, window: { ...api.window, showOpenDialog: vi.fn() } };
});

const matchingUri = (uri: URI): unknown => expect.objectContaining({ scheme: uri.scheme, path: uri.path });

const queryText = 'SELECT Id, Name FROM Account';
const queryData = {
  done: true,
  totalSize: 2,
  records: [
    { attributes: { type: 'Account', url: '/sobjects/Account/001' }, Id: '001', Name: 'Acme, "Café"\n東京' },
    { attributes: { type: 'Account', url: '/sobjects/Account/002' }, Id: '002', Name: 'Plain' }
  ]
};
const expectedContents = {
  csv: 'Id,Name\n001,"Acme, ""Café""\n東京"\n002,Plain',
  json: `[
  {
    "attributes": {
      "type": "Account",
      "url": "/sobjects/Account/001"
    },
    "Id": "001",
    "Name": "Acme, \\"Café\\"\\n東京"
  },
  {
    "attributes": {
      "type": "Account",
      "url": "/sobjects/Account/002"
    },
    "Id": "002",
    "Name": "Plain"
  }
]`
};
const writeFile = vi.mocked(vscode.workspace.fs.writeFile);
const revealFile = vi.mocked(vscode.commands.executeCommand);
const showSuccessNotification = vi.fn<NotificationModeService['Service']['showSuccessNotification']>();
const promptMessages = {
  overwriteConfirmation: (path: string) => `Overwrite ${path}?`,
  overwriteButton: 'Overwrite',
  chooseDifferentFolder: 'Choose a different folder',
  selectFolder: 'Select Folder'
};
const fsLayer = FsServiceLayer.pipe(Layer.provide(Layer.succeed(WebFileSystemProvider, { get: () => undefined })));
const exportLayer = Layer.mergeAll(
  fsLayer,
  WorkspaceServiceLayer,
  PromptServiceLayer.pipe(
    Layer.provide(Layer.mergeAll(fsLayer, ProjectServiceLayer, Layer.succeed(PromptMessages, promptMessages))),
    Layer.provide(WorkspaceServiceLayer)
  ),
  Layer.succeed(NotificationModeService, {
    showSuccessNotification
  } as unknown as NotificationModeService['Service']),
  Layer.succeed(ChannelService, {
    appendToChannel: () => Effect.void
  } as unknown as ChannelService['Service'])
);

const setup = (scheme: 'file' | 'memfs', format: FileFormat = 'csv') => {
  const workspaceUri = URI.from({ scheme, path: '/project' });
  const document = {
    uri: Utils.joinPath(workspaceUri, 'scripts', 'soql', 'Accounts.soql'),
    getText: () => queryText
  } as vscode.TextDocument;
  const destination = Utils.joinPath(workspaceUri, 'scripts', 'soql', `Accounts.${format}`);
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    get: () => [{ uri: workspaceUri, name: 'project', index: 0 }]
  });
  vi.mocked(vscode.window.showSaveDialog).mockResolvedValue(destination);
  vi.mocked(vscode.window.showInputBox).mockResolvedValue('Accounts');
  vi.mocked(vscode.window.showQuickPick).mockImplementation(async items => (await items)[0]);
  vi.mocked(vscode.workspace.fs.stat).mockRejectedValue(vscode.FileSystemError.FileNotFound(destination));
  writeFile.mockResolvedValue(undefined);
  showSuccessNotification.mockReturnValue(Effect.void);
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({
    isActive: true,
    exports: {
      v2: { services: { ChannelService, FsService, NotificationModeService, PromptService, WorkspaceService } }
    }
  } as vscode.Extension<unknown>);

  const view = new QueryDataViewService([], queryData, document);
  return {
    destination,
    document,
    run: () =>
      saveQueryResults({ queryText, queryData, format, document }).pipe(Effect.provide(exportLayer), Effect.runPromise),
    receiveSaveMessage: () =>
      view['handleMessageEffect']({ type: 'save_records', format }).pipe(Effect.provide(exportLayer), Effect.runPromise)
  };
};

afterEach(() => vi.restoreAllMocks());

describe('SOQL export workflow', () => {
  it.each([
    ['file', 'csv'],
    ['file', 'json'],
    ['memfs', 'csv'],
    ['memfs', 'json']
  ] as const)('writes %s %s bytes, reveals the file, then notifies', async (scheme, format) => {
    const { destination, document, run } = setup(scheme, format);
    revealFile.mockImplementation(() => {
      expect(writeFile).toHaveBeenCalledTimes(1);
      expect(showSuccessNotification).not.toHaveBeenCalled();
      return Promise.resolve(undefined);
    });

    expect((await run()).toString()).toBe(destination.toString());

    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      matchingUri(destination),
      new TextEncoder().encode(expectedContents[format])
    );
    expect(revealFile).toHaveBeenCalledExactlyOnceWith('revealInExplorer', matchingUri(destination));
    expect(showSuccessNotification).toHaveBeenCalledExactlyOnceWith(
      messages.save_query_results_text,
      nls.localize('info_file_save_success', `Accounts.${format}`)
    );
    if (scheme === 'file') {
      expect(vscode.window.showSaveDialog).toHaveBeenCalledExactlyOnceWith({ defaultUri: matchingUri(destination) });
      expect(vscode.window.showInputBox).not.toHaveBeenCalled();
      expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    } else {
      expect(vscode.window.showSaveDialog).not.toHaveBeenCalled();
      expect(vscode.window.showInputBox).toHaveBeenCalledTimes(1);
      expect(vi.mocked(vscode.window.showInputBox).mock.calls[0][0]).toMatchObject({
        prompt: nls.localize('soql_export_results_file_name_prompt'),
        value: 'Accounts'
      });
      expect(vscode.window.showQuickPick).toHaveBeenCalledExactlyOnceWith(
        expect.arrayContaining([
          {
            label: 'scripts/soql',
            description: nls.localize('soql_output_dir_default_description'),
            uri: matchingUri(Utils.dirname(document.uri))
          }
        ]),
        { placeHolder: nls.localize('soql_output_dir_prompt'), matchOnDescription: true }
      );
    }
  });

  it('uses the save-dialog destination outside the workspace without revealing it', async () => {
    const { run } = setup('file', 'json');
    const destination = URI.file('/exports/Renamed.json');
    vi.mocked(vscode.window.showSaveDialog).mockResolvedValue(destination);

    expect((await run()).toString()).toBe(destination.toString());

    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      matchingUri(destination),
      new TextEncoder().encode(expectedContents.json)
    );
    expect(revealFile).not.toHaveBeenCalled();
    expect(showSuccessNotification).toHaveBeenCalledExactlyOnceWith(
      messages.save_query_results_text,
      nls.localize('info_file_save_success', 'Renamed.json')
    );
  });

  it('normalizes the entered name, honors the selected directory, and confirms overwrite', async () => {
    const { run } = setup('memfs');
    const directory = URI.parse('memfs:/project/exports');
    const destination = Utils.joinPath(directory, 'Renamed.csv');
    vi.mocked(vscode.window.showInputBox).mockResolvedValue('  Renamed.CSV  ');
    vi.mocked(vscode.window.showQuickPick).mockImplementation(async items => (await items).at(-1));
    vi.mocked(vscode.window.showOpenDialog).mockResolvedValue([directory]);
    vi.mocked(vscode.workspace.fs.stat).mockResolvedValue({ type: vscode.FileType.File, ctime: 0, mtime: 0, size: 5 });
    (vscode.window.showWarningMessage as Mock).mockResolvedValue(promptMessages.overwriteButton);

    expect((await run()).toString()).toBe(destination.toString());

    expect(vscode.window.showWarningMessage).toHaveBeenCalledExactlyOnceWith(
      promptMessages.overwriteConfirmation(destination.path),
      { modal: true },
      promptMessages.overwriteButton
    );
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      matchingUri(destination),
      new TextEncoder().encode(expectedContents.csv)
    );
    expect(revealFile).toHaveBeenCalledExactlyOnceWith('revealInExplorer', matchingUri(destination));
  });

  it.each(['save dialog', 'file name', 'output directory', 'custom directory', 'overwrite'] as const)(
    'propagates cancellation at %s; the message adapter exits silently',
    async stage => {
      const { run, receiveSaveMessage } = setup(stage === 'save dialog' ? 'file' : 'memfs');
      if (stage === 'save dialog') vi.mocked(vscode.window.showSaveDialog).mockResolvedValue(undefined);
      if (stage === 'file name') vi.mocked(vscode.window.showInputBox).mockResolvedValue(undefined);
      if (stage === 'output directory') vi.mocked(vscode.window.showQuickPick).mockResolvedValue(undefined);
      if (stage === 'custom directory') {
        vi.mocked(vscode.window.showQuickPick).mockImplementation(async items => (await items).at(-1));
        vi.mocked(vscode.window.showOpenDialog).mockResolvedValue(undefined);
      }
      if (stage === 'overwrite') {
        vi.mocked(vscode.workspace.fs.stat).mockResolvedValue({
          type: vscode.FileType.File,
          ctime: 0,
          mtime: 0,
          size: 5
        });
        vi.mocked(vscode.window.showWarningMessage).mockResolvedValue(undefined);
      }

      await expect(run()).rejects.toMatchObject({ _tag: 'UserCancellationError' });
      await receiveSaveMessage();

      expect(writeFile).not.toHaveBeenCalled();
      expect(revealFile).not.toHaveBeenCalled();
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    }
  );

  it.each(['file', 'memfs'] as const)(
    'propagates %s write failures; the message adapter shows the save error',
    async scheme => {
      const { destination, run, receiveSaveMessage } = setup(scheme);
      writeFile.mockRejectedValue(vscode.FileSystemError.NoPermissions('Cannot write export'));

      await expect(run()).rejects.toMatchObject({ _tag: 'FsServiceError', function: 'writeFile' });
      expect(writeFile).toHaveBeenCalledExactlyOnceWith(
        matchingUri(destination),
        new TextEncoder().encode(expectedContents.csv)
      );
      await receiveSaveMessage();

      expect(revealFile).not.toHaveBeenCalled();
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(nls.localize('error_data_view_save'));
    }
  );

  it.each(['file', 'memfs'] as const)('exports a %s save_records message through the same workflow', async scheme => {
    const { destination, receiveSaveMessage } = setup(scheme, 'json');

    await receiveSaveMessage();

    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      matchingUri(destination),
      new TextEncoder().encode(expectedContents.json)
    );
    expect(showSuccessNotification).toHaveBeenCalledTimes(1);
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });
});
