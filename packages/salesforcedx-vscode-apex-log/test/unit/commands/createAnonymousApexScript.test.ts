/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, type SalesforceVSCodeServicesApi } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { FsService } from 'salesforcedx-vscode-services/src/vscode/fsService';
import { WorkspaceService } from 'salesforcedx-vscode-services/src/vscode/workspaceService';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { createAnonymousApexScriptCommand } from '../../../src/commands/createAnonymousApexScript';

const { applyEdit, createFile } = vi.hoisted(() => ({
  applyEdit: vi.fn<(edit: vscode.WorkspaceEdit) => Promise<boolean>>(),
  createFile: vi.fn<vscode.WorkspaceEdit['createFile']>()
}));

vi.mock('vscode', async importOriginal => {
  const api = await importOriginal<typeof vscode>();
  return {
    ...api,
    workspace: { ...api.workspace, applyEdit },
    WorkspaceEdit: class {
      public readonly createFile = createFile;
    }
  };
});

const workspaceUri = URI.parse('memfs:/project');
const scriptUri = Utils.joinPath(workspaceUri, 'scripts', 'apex', 'anonymous.apex');
const stat = { type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 };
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
        services: { FsService, WorkspaceService }
      } as unknown as SalesforceVSCodeServicesApi)
    }),
    Effect.provideService(
      WorkspaceService,
      new WorkspaceService({
        getWorkspaceInfo: () => Effect.succeed(workspaceInfo),
        getWorkspaceInfoOrThrow: () => Effect.succeed(workspaceInfo)
      })
    ),
    Effect.provide(FsService.Default),
    Effect.runPromise
  );

describe('Open Anonymous Apex Script', () => {
  it('creates the starter file once across overlapping opens', async () => {
    let created = false;
    vi.mocked(vscode.workspace.fs.stat).mockImplementation(async () => {
      if (!created) throw vscode.FileSystemError.FileNotFound(scriptUri);
      return stat;
    });
    applyEdit.mockImplementation(async () => {
      await Promise.resolve();
      created = true;
      return true;
    });
    vi.mocked(vscode.window.showTextDocument).mockResolvedValue({} as vscode.TextEditor);

    await Promise.all([run(), run()]);

    expect(createFile).toHaveBeenCalledExactlyOnceWith(scriptUri, {
      ignoreIfExists: true,
      contents: new TextEncoder().encode("System.debug('hello, world');\n")
    });
    expect(applyEdit).toHaveBeenCalledTimes(1);
    expect(vscode.window.showTextDocument).toHaveBeenCalledTimes(2);
    expect(vscode.window.showTextDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheme: scriptUri.scheme, path: scriptUri.path }),
      undefined
    );
  });

  it('reports a rejected create-file edit without trying to open the script', async () => {
    vi.mocked(vscode.workspace.fs.stat).mockRejectedValue(vscode.FileSystemError.FileNotFound(scriptUri));
    applyEdit.mockResolvedValue(false);

    await expect(run()).rejects.toThrow(
      'Could not create the anonymous Apex script at /project/scripts/apex/anonymous.apex.'
    );
    expect(vscode.window.showTextDocument).not.toHaveBeenCalled();
  });

  it('does not attempt to create a file when stat fails with a permission error', async () => {
    vi.mocked(vscode.workspace.fs.stat).mockRejectedValue(vscode.FileSystemError.NoPermissions('Permission denied'));

    await expect(run()).rejects.toThrow('Permission denied');
    expect(applyEdit).not.toHaveBeenCalled();
    expect(vscode.window.showTextDocument).not.toHaveBeenCalled();
  });
});
