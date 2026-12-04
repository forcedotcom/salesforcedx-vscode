/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, type SalesforceVSCodeServicesApiV2 } from '@salesforce/effect-ext-utils';
import { FsService, WorkspaceService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { FsServiceLayer } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { WebFileSystemProvider } from 'salesforcedx-vscode-services/src/virtualFsProvider/webFileSystemProvider';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { createAnonymousApexScriptCommand } from '../../../src/commands/createAnonymousApexScript';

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
const scriptUri = Utils.joinPath(workspaceUri, 'scripts', 'apex', 'anonymous.apex');
const fileStat = { type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 };
const stat = vi.mocked(vscode.workspace.fs.stat);
const writeFile = vi.mocked(vscode.workspace.fs.writeFile);
const createDirectory = vi.mocked(vscode.workspace.fs.createDirectory);
const showTextDocument = vi.mocked(vscode.window.showTextDocument);
const workspaceInfo = {
  uri: workspaceUri,
  path: workspaceUri.toString(),
  fsPath: workspaceUri.fsPath,
  isEmpty: false as const,
  isVirtualFs: true,
  cwd: workspaceUri.fsPath
};

const run = () =>
  createAnonymousApexScriptCommand().pipe(
    Effect.provideService(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: { services: { FsService, WorkspaceService } }
      } as unknown as SalesforceVSCodeServicesApiV2)
    }),
    Effect.provideService(
      WorkspaceService,
      WorkspaceService.of({
        getWorkspaceInfo: () => Effect.succeed(workspaceInfo),
        getWorkspaceInfoOrThrow: () => Effect.succeed(workspaceInfo)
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
  showTextDocument.mockResolvedValue({} as vscode.TextEditor);
});

describe('Open Anonymous Apex Script', () => {
  it('creates the starter file once across overlapping opens', async () => {
    let created = false;
    stat.mockImplementation(async () => {
      if (!created) throw vscode.FileSystemError.FileNotFound(scriptUri);
      return fileStat;
    });
    writeFile.mockImplementation(async () => {
      await Promise.resolve();
      created = true;
    });

    await Promise.all([run(), run()]);

    expect(createDirectory).toHaveBeenCalledExactlyOnceWith(Utils.dirname(scriptUri));
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      scriptUri,
      new TextEncoder().encode("System.debug('hello, world');\n")
    );
    expect(showTextDocument).toHaveBeenCalledTimes(2);
    expect(showTextDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheme: scriptUri.scheme, path: scriptUri.path }),
      undefined
    );
  });

  it('reopens unsaved edits when the script is missing from disk', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.FileNotFound(scriptUri));
    documents.mockReturnValue([{ uri: scriptUri, isDirty: true }]);

    await run();

    expect(createDirectory).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(showTextDocument).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scheme: scriptUri.scheme, path: scriptUri.path }),
      undefined
    );
  });

  it('reports a write failure without trying to open the script', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.FileNotFound(scriptUri));
    writeFile.mockRejectedValue(vscode.FileSystemError.NoPermissions('Cannot write script'));

    await expect(run()).rejects.toThrow('Cannot write script');
    expect(showTextDocument).not.toHaveBeenCalled();
  });

  it('does not attempt to create a file when stat fails with a permission error', async () => {
    stat.mockRejectedValue(vscode.FileSystemError.NoPermissions('Permission denied'));

    await expect(run()).rejects.toThrow('Permission denied');
    expect(writeFile).not.toHaveBeenCalled();
    expect(showTextDocument).not.toHaveBeenCalled();
  });
});
