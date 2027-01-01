/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import { relativePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import { SFDX_WORKSPACE_ROOT } from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import {
  WORKSPACE_FIND_FILES_REQUEST,
  type WorkspaceFindFilesParams,
  type WorkspaceFindFilesResult
} from '@salesforce/salesforcedx-lightning-lsp-common/lspCustomRequests';
import * as Glob from 'effect/Glob';
import { isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as path from 'node:path';
import { URI, Utils } from 'vscode-uri';

export const sfdxPackageDirectoryUris = ['force-app', 'utils', 'registered-empty-folder'].map(directory =>
  Utils.joinPath(URI.file(SFDX_WORKSPACE_ROOT), directory).toString()
);

/** Simulates the client's workspace/findFiles request using workspace fixture paths. */
export const createMockWorkspaceFindFilesConnection = (workspaceRoot: string, relativePaths: readonly string[]) => ({
  sendRequest: (method: string, params: Partial<WorkspaceFindFilesParams>): Promise<WorkspaceFindFilesResult> => {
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
      const glob = Glob.make(pattern);
      const matchBasename = !pattern.includes('/');
      return relativePaths
        .map(relative => path.resolve(workspaceRoot, relative))
        .filter(fullPath => {
          const relFromBase = relativePath(basePath, fullPath);
          return (
            relFromBase !== '..' &&
            !relFromBase.startsWith('../') &&
            !path.isAbsolute(relFromBase) &&
            Glob.match(glob, matchBasename ? path.posix.basename(relFromBase) : relFromBase)
          );
        })
        .map(fullPath => URI.file(fullPath).toString());
    });
    return Promise.resolve(
      Result.match(result, {
        onSuccess: uris => ({ uris }),
        onFailure: error => ({ error: getMessageFromError(error) })
      })
    );
  }
});
