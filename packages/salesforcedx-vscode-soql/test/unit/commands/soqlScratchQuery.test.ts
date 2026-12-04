/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FsService, WorkspaceService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { FsServiceLayer } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { WebFileSystemProvider } from 'salesforcedx-vscode-services/src/virtualFsProvider/webFileSystemProvider';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { soqlOpenScratchQuery } from '../../../src/commands/soqlScratchQuery';
import { BUILDER_VIEW_TYPE, OPEN_WITH_COMMAND } from '../../../src/constants';

const { documents } = vi.hoisted(() => ({
  documents: vi.fn<() => ReadonlyArray<Pick<vscode.TextDocument, 'uri' | 'isDirty'>>>()
}));

vi.mock('vscode', async importOriginal => {
  const api = await importOriginal<typeof vscode>();
  return {
    ...api,
    workspace: {
      ...api.workspace,
      get textDocuments() {
        return documents();
      }
    }
  };
});

const workspaceUri = URI.parse('memfs:/project');
const queryUri = Utils.joinPath(workspaceUri, 'scripts', 'soql', 'query.soql');
const workspaceInfo = Effect.succeed({
  uri: workspaceUri,
  path: workspaceUri.toString(),
  fsPath: workspaceUri.fsPath,
  isEmpty: false as const,
  isVirtualFs: true,
  cwd: workspaceUri.fsPath
});
const fileStat = { type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 };
const stat = vi.mocked(vscode.workspace.fs.stat);
const writeFile = vi.mocked(vscode.workspace.fs.writeFile);
const createDirectory = vi.mocked(vscode.workspace.fs.createDirectory);
const openEditor = vi.mocked(vscode.commands.executeCommand);
const run = () =>
  soqlOpenScratchQuery().pipe(
    Effect.provideService(
      WorkspaceService,
      WorkspaceService.of({
        getWorkspaceInfo: () => workspaceInfo,
        getWorkspaceInfoOrThrow: () => workspaceInfo
      })
    ),
    Effect.provide(FsServiceLayer),
    Effect.provideService(WebFileSystemProvider, { get: () => undefined }),
    Effect.runPromise
  );

beforeEach(() => {
  vi.resetAllMocks();
  documents.mockReturnValue([]);
  createDirectory.mockResolvedValue(undefined);
  writeFile.mockResolvedValue(undefined);
  openEditor.mockResolvedValue(undefined);
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({
    isActive: true,
    exports: {
      v2: { services: { FsService, WorkspaceService } }
    }
  } as vscode.Extension<unknown>);
});

describe('Open SOQL Builder scratch query', () => {
  it('creates a blank query once and opens it in the builder across concurrent launches', async () => {
    stat.mockRejectedValueOnce(vscode.FileSystemError.FileNotFound(queryUri)).mockResolvedValue(fileStat);

    await Promise.all([run(), run()]);

    expect(createDirectory).toHaveBeenCalledExactlyOnceWith(Utils.dirname(queryUri));
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(queryUri, new Uint8Array());
    expect(openEditor).toHaveBeenCalledTimes(2);
    expect(openEditor).toHaveBeenNthCalledWith(
      1,
      OPEN_WITH_COMMAND,
      expect.objectContaining({ scheme: queryUri.scheme, path: queryUri.path }),
      BUILDER_VIEW_TYPE
    );
    expect(openEditor).toHaveBeenNthCalledWith(
      2,
      OPEN_WITH_COMMAND,
      expect.objectContaining({ scheme: queryUri.scheme, path: queryUri.path }),
      BUILDER_VIEW_TYPE
    );
  });

  it('reopens an unsaved query even when it is absent from disk', async () => {
    documents.mockReturnValue([{ uri: queryUri, isDirty: true }]);

    await run();

    expect(stat).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(createDirectory).not.toHaveBeenCalled();
    expect(openEditor).toHaveBeenCalledExactlyOnceWith(OPEN_WITH_COMMAND, queryUri, BUILDER_VIEW_TYPE);
  });

  it('does not open the builder if creating the query file fails', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.FileNotFound(queryUri));
    writeFile.mockRejectedValue(vscode.FileSystemError.NoPermissions('Cannot write query'));

    await expect(run()).rejects.toThrow('Cannot write query');

    expect(openEditor).not.toHaveBeenCalled();
  });

  it('preserves an existing query without writing it', async () => {
    stat.mockResolvedValue(fileStat);

    await run();

    expect(writeFile).not.toHaveBeenCalled();
    expect(createDirectory).not.toHaveBeenCalled();
    expect(openEditor).toHaveBeenCalledExactlyOnceWith(
      OPEN_WITH_COMMAND,
      expect.objectContaining({ scheme: queryUri.scheme, path: queryUri.path }),
      BUILDER_VIEW_TYPE
    );
  });

  it('reports a write failure after checking the query path fails', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.NoPermissions('Cannot stat query'));
    writeFile.mockRejectedValue(vscode.FileSystemError.NoPermissions('Cannot write query'));

    await expect(run()).rejects.toThrow('Cannot write query');

    expect(writeFile).toHaveBeenCalledExactlyOnceWith(queryUri, new Uint8Array());
    expect(openEditor).not.toHaveBeenCalled();
  });
});
