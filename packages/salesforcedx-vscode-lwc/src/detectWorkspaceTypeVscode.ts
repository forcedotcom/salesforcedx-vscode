/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { detectWorkspaceFromFiles } from '@salesforce/salesforcedx-lightning-lsp-common';
import type { FsService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isNonEmpty } from 'effect/String';
import { FileType } from 'vscode';
import { type URI, Utils } from 'vscode-uri';

type WorkspaceFs = Pick<FsService['Service'], 'stat' | 'readFile'>;

// URI joins use POSIX paths, which would let `..` move above a drive or UNC share root.
const isWindowsFileRoot = (uri: URI): boolean =>
  uri.scheme === 'file' && (uri.authority ? /^\/[^/]+\/?$/.test(uri.path) : /^\/[a-z]:\/?$/i.test(uri.path));

/** Detects a single workspace root, or accepts multiple roots only if all are CORE_PARTIAL. */
export const detectWorkspaceType = (workspaceRoots: readonly URI[], fs: WorkspaceFs) => {
  const detect = (root: URI) =>
    detectWorkspaceFromFiles({
      fileExists: file =>
        file.startsWith('../') && isWindowsFileRoot(root)
          ? Effect.succeed(false)
          : fs.stat(Utils.joinPath(root, file)).pipe(
              Effect.map(stat => stat.type === FileType.File),
              Effect.orElseSucceed(() => false)
            ),
      readFileContent: file => fs.readFile(Utils.joinPath(root, file)).pipe(Effect.orElseSucceed(() => undefined))
    });

  const roots = workspaceRoots.filter(({ path }) => isNonEmpty(path));
  if (roots.length === 0) {
    return Effect.succeed('UNKNOWN' as const);
  }
  if (roots.length === 1) {
    return detect(roots[0]);
  }
  return Effect.findFirst(roots, root => detect(root).pipe(Effect.map(type => type !== 'CORE_PARTIAL'))).pipe(
    Effect.map(nonCoreRoot => (Option.isSome(nonCoreRoot) ? 'UNKNOWN' : 'CORE_PARTIAL'))
  );
};
