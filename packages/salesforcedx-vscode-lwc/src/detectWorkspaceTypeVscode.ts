/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { detectWorkspaceHelper, type WorkspaceFileSystem } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { FileType, workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';

/** Resolve path to URI, preserving workspace folder URI scheme if possible. */
const toUri = (filePath: string): URI => {
  const relativePath = process.platform === 'win32' ? filePath.replaceAll('\\', '/') : filePath;
  const fileUri = /^(?:[/\\]|[a-z]:[/\\])/i.test(filePath)
    ? URI.file(filePath)
    : Utils.resolvePath(URI.file(process.cwd()), relativePath);
  const folder = workspace.workspaceFolders?.find(({ uri }) => {
    const folderPath = uri.path.replace(/\/$/, '');
    return (
      (uri.scheme !== 'file' || uri.authority.toLowerCase() === fileUri.authority.toLowerCase()) &&
      (fileUri.path === folderPath || fileUri.path.startsWith(`${folderPath}/`))
    );
  });
  return folder && folder.uri.scheme !== 'file' ? folder.uri.with({ path: fileUri.path }) : fileUri;
};

/**
 * Checks if a file exists using VS Code workspace API.
 * In web mode, preserves the workspace folder's URI scheme (memfs, file, etc.)
 */
const fileExists = (filePath: string): Promise<boolean> =>
  Effect.tryPromise(() => workspace.fs.stat(toUri(filePath))).pipe(
    Effect.map(stat => stat.type === FileType.File),
    Effect.orElseSucceed(() => false),
    Effect.runPromise
  );

/**
 * Reads file content as string using VS Code workspace API.
 * In web mode, preserves the workspace folder's URI scheme (memfs, file, etc.)
 */
const readFileContent = (filePath: string): Promise<string | undefined> =>
  Effect.tryPromise(async () => Buffer.from(await workspace.fs.readFile(toUri(filePath))).toString('utf8')).pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.runPromise
  );

const vsCodeFs: WorkspaceFileSystem = { fileExists, readFileContent };

/**
 * @param workspaceRoots
 * @returns WorkspaceType, actively not supporting workspaces of mixed type
 */
export const detectWorkspaceType = (workspaceRoots: string[]) => {
  if (workspaceRoots.length === 0) {
    return Effect.succeed('UNKNOWN' as const);
  }
  if (workspaceRoots.length === 1) {
    return Effect.promise(() => detectWorkspaceHelper(workspaceRoots[0], vsCodeFs));
  }
  return Effect.findFirst(workspaceRoots, root =>
    Effect.promise(() => detectWorkspaceHelper(root, vsCodeFs)).pipe(Effect.map(type => type !== 'CORE_PARTIAL'))
  ).pipe(Effect.map(nonCoreRoot => (Option.isSome(nonCoreRoot) ? 'UNKNOWN' : 'CORE_PARTIAL')));
};
