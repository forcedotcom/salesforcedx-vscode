/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { FsService } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { WorkspaceService } from 'salesforcedx-vscode-services/src/vscode/workspaceService';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { soqlOpenScratchQuery } from '../../../src/commands/soqlScratchQuery';
import { BUILDER_VIEW_TYPE, OPEN_WITH_COMMAND } from '../../../src/constants';

const { applyEdit, createFile, documents } = vi.hoisted(() => ({
  applyEdit: vi.fn<typeof vscode.workspace.applyEdit>(),
  createFile: vi.fn<vscode.WorkspaceEdit['createFile']>(),
  documents: vi.fn<() => ReadonlyArray<Pick<vscode.TextDocument, 'uri' | 'isDirty'>>>()
}));

vi.mock('vscode', async importOriginal => {
  const api = await importOriginal<typeof vscode>();
  return {
    ...api,
    workspace: {
      ...api.workspace,
      applyEdit,
      get textDocuments() {
        return documents();
      }
    },
    WorkspaceEdit: class {
      public readonly createFile = createFile;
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
const openEditor = vi.mocked(vscode.commands.executeCommand);
const run = () =>
  soqlOpenScratchQuery().pipe(
    Effect.provideService(
      WorkspaceService,
      new WorkspaceService({
        getWorkspaceInfo: () => workspaceInfo,
        getWorkspaceInfoOrThrow: () => workspaceInfo
      })
    ),
    Effect.provide(FsService.Default),
    Effect.runPromise
  );

beforeEach(() => {
  vi.resetAllMocks();
  documents.mockReturnValue([]);
  openEditor.mockResolvedValue(undefined);
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({
    isActive: true,
    exports: {
      services: { FsService, WorkspaceService }
    }
  } as vscode.Extension<unknown>);
});

describe('Open SOQL Builder scratch query', () => {
  it('creates a blank query once and opens it in the builder across concurrent launches', async () => {
    stat.mockRejectedValueOnce(vscode.FileSystemError.FileNotFound(queryUri)).mockResolvedValue(fileStat);
    applyEdit.mockResolvedValue(true);

    await Promise.all([run(), run()]);

    expect(createFile).toHaveBeenCalledExactlyOnceWith(queryUri, { ignoreIfExists: true });
    expect(applyEdit).toHaveBeenCalledTimes(1);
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
    expect(applyEdit).not.toHaveBeenCalled();
    expect(openEditor).toHaveBeenCalledExactlyOnceWith(OPEN_WITH_COMMAND, queryUri, BUILDER_VIEW_TYPE);
  });

  it('preserves a folder that occupies the scratch query path', async () => {
    stat.mockResolvedValue({ ...fileStat, type: vscode.FileType.Directory });

    await expect(run()).rejects.toThrow('Could not create the SOQL query at /project/scripts/soql/query.soql.');

    expect(applyEdit).not.toHaveBeenCalled();
    expect(openEditor).not.toHaveBeenCalled();
  });

  it('does not open the builder if creating the query file fails', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.FileNotFound(queryUri));
    applyEdit.mockResolvedValue(false);

    await expect(run()).rejects.toThrow('Could not create the SOQL query at /project/scripts/soql/query.soql.');

    expect(openEditor).not.toHaveBeenCalled();
  });
});
