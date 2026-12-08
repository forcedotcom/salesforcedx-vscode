/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/**
 * Mock LSP client for workspace/findFiles. Simulates the client (e.g. VS Code) so the server
 * discovers files via the request instead of a server-side cache. Shared by Aura and LWC tests.
 */
import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import { isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import { Minimatch } from 'minimatch';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { URI } from 'vscode-uri';
import { WORKSPACE_FIND_FILES_REQUEST } from '../lspCustomRequests';

/** Normalize path to forward slashes for consistent glob matching. */
const toForwardSlashes = (p: string): string => p.replaceAll('\\', '/');

const matchPattern = (relativePath: string, pattern: string): boolean => {
  const m = new Minimatch(toForwardSlashes(pattern), { matchBase: true });
  return m.match(toForwardSlashes(relativePath));
};

const findFilesOnDisk = (dirPath: string, basePath: string, pattern: string): string[] => {
  const resolvedDir = path.resolve(dirPath);
  if (!fs.existsSync(resolvedDir)) {
    return [];
  }
  const entries = Result.try(() => fs.readdirSync(resolvedDir, { withFileTypes: true })).pipe(
    Result.getOrElse(() => [])
  );
  return entries.flatMap(entry =>
    Result.try(() => {
      const fullPath = path.join(resolvedDir, entry.name);
      if (entry.isDirectory()) {
        return findFilesOnDisk(fullPath, basePath, pattern);
      }
      if (entry.isFile()) {
        const relativePath = toForwardSlashes(path.relative(basePath, fullPath));
        if (matchPattern(relativePath, pattern)) {
          return [fullPath];
        }
      }
      return [];
    }).pipe(Result.getOrElse(() => []))
  );
};

/**
 * Creates a mock connection that handles workspace/findFiles by discovering files on disk
 * under the given base path (or from options.relativePaths when disk read is unavailable).
 */
export const createMockWorkspaceFindFilesConnection = (
  _workspaceRoot: string,
  options: {
    /** When set, use this list of relative paths instead of reading disk (e.g. when Jest cannot read workspace). */
    relativePaths?: string[];
  } = {}
) => ({
  sendRequest: (
    method: string,
    params: { baseFolderUri?: string; pattern?: string },
    _token?: unknown
  ): Promise<{ uris?: string[]; error?: string }> => {
    if (method !== WORKSPACE_FIND_FILES_REQUEST) {
      return Promise.resolve({ error: `Unknown method: ${method}` });
    }
    const baseFolderUri = params?.baseFolderUri;
    const pattern = params?.pattern;
    if (isUndefined(baseFolderUri) || isUndefined(pattern)) {
      return Promise.resolve({ error: 'Missing baseFolderUri or pattern' });
    }
    const result = Result.try(() => {
      const basePath = path.resolve(URI.parse(baseFolderUri).fsPath);
      const normalizedPattern = toForwardSlashes(pattern);
      // Resolve relative paths from the workspace root, then keep matches under basePath.
      const files = options.relativePaths?.length
        ? options.relativePaths
            .map(rel => path.resolve(_workspaceRoot, rel))
            .filter(fullPath => {
              const relFromBase = path.relative(basePath, fullPath);
              return (
                !relFromBase.startsWith('..') &&
                !path.isAbsolute(relFromBase) &&
                matchPattern(relFromBase, normalizedPattern)
              );
            })
        : findFilesOnDisk(basePath, basePath, pattern);
      return files.map(f => URI.file(f).toString());
    });
    return Promise.resolve(
      Result.match(result, {
        onSuccess: uris => ({ uris }),
        onFailure: error => ({ error: getMessageFromError(error) })
      })
    );
  }
});
