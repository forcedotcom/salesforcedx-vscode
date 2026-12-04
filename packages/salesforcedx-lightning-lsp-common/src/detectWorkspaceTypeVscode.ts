/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { path } from '@salesforce/effect-ext-utils/path';
import * as Effect from 'effect/Effect';
import { FileType, workspace } from 'vscode';
import { URI } from 'vscode-uri';
import { detectWorkspaceHelper, type WorkspaceFileSystem } from './shared';

/** Resolve path to URI, preserving workspace folder URI scheme if possible. */
const toUri = (filePath: string): URI => {
  // Try to find a workspace folder that contains this path
  const workspaceFolders = workspace.workspaceFolders ?? [];
  for (const folder of workspaceFolders) {
    const folderPath = folder.uri.fsPath || folder.uri.path;
    if (filePath.startsWith(folderPath)) {
      // Construct URI relative to workspace folder to preserve scheme
      const relativePath = path.relative(folderPath, filePath);
      return URI.parse(`${folder.uri.toString()}/${relativePath.split(path.sep).join('/')}`);
    }
  }
  // Fallback to file:// URI
  return URI.file(filePath);
};

/**
 * Checks if a file exists using VS Code workspace API.
 * In web mode, preserves the workspace folder's URI scheme (memfs, file, etc.)
 */
const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    const fileUri = toUri(path.resolve(filePath));
    const stat = await workspace.fs.stat(fileUri);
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
  try {
    const fileUri = toUri(path.resolve(filePath));
    const fileContent = await workspace.fs.readFile(fileUri);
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
  return Effect.gen(function* () {
    for (const root of workspaceRoots) {
      const type = yield* Effect.promise(() => detectWorkspaceHelper(root, vsCodeFs));
      if (type !== 'CORE_PARTIAL') {
        return 'UNKNOWN' as const;
      }
    }
    return 'CORE_PARTIAL' as const;
  });
};
