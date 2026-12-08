/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { FileType, workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { detectWorkspaceHelper, type WorkspaceFileSystem } from './shared';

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
const fileExists = async (filePath: string): Promise<boolean> => {
  // eslint-disable-next-line functional/no-try-statements -- The shared Promise adapter treats URI conversion and stat failures as a missing file.
  try {
    const stat = await workspace.fs.stat(toUri(filePath));
    return stat.type === FileType.File;
  } catch {
    return false;
  }
};

/**
 * Reads file content as string using VS Code workspace API.
 * In web mode, preserves the workspace folder's URI scheme (memfs, file, etc.)
 */
const readFileContent = async (filePath: string): Promise<string | undefined> => {
  // eslint-disable-next-line functional/no-try-statements -- The shared Promise adapter returns undefined for URI conversion and read failures.
  try {
    const fileContent = await workspace.fs.readFile(toUri(filePath));
    return Buffer.from(fileContent).toString('utf8');
  } catch {
    return undefined;
  }
};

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
