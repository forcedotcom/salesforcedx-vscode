/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import type * as Cause from 'effect/Cause';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as path from 'node:path';
import { parsePackageJson } from './utils';

const SFDX_PROJECT = 'sfdx-project.json';

export const WorkspaceType = Schema.Literals([
  'STANDARD',
  'STANDARD_LWC',
  'MONOREPO',
  'MONOREPO_LWC',
  'SFDX',
  'CORE_ALL',
  'CORE_PARTIAL',
  'UNKNOWN'
]);
export type WorkspaceType = typeof WorkspaceType.Type;

// can be used by LSPFileAccessor or "normal" fs
export type WorkspaceFileSystem = {
  fileExists: (path: string) => Promise<boolean>;
  readFileContent: (path: string) => Promise<string | undefined>;
};

type WorkspaceFileProbes = {
  fileExists: (relativePath: string) => Effect.Effect<boolean, Cause.UnknownError>;
  readFileContent: (relativePath: string) => Effect.Effect<string | undefined, Cause.UnknownError>;
};

export const isLWC = (type: WorkspaceType): boolean =>
  type === 'SFDX' || type === 'STANDARD_LWC' || type === 'CORE_ALL' || type === 'CORE_PARTIAL';

export const getSfdxProjectFile = (root: string): string => path.join(root, SFDX_PROJECT);

export const detectWorkspaceHelper = (root: string, fs: WorkspaceFileSystem): Promise<WorkspaceType> =>
  detectWorkspaceFromFiles({
    fileExists: file => Effect.tryPromise(() => fs.fileExists(path.join(root, file))),
    readFileContent: file => Effect.tryPromise(() => fs.readFileContent(path.join(root, file)))
  }).pipe(
    Effect.catchTag('UnknownError', ({ cause }) => Effect.die(cause)),
    Effect.runPromise
  );

/** Detects the type of one workspace by probing paths relative to its root. */
export const detectWorkspaceFromFiles = Effect.fnUntraced(function* (fs: WorkspaceFileProbes) {
  if (yield* fs.fileExists(SFDX_PROJECT)) {
    return 'SFDX';
  }
  if (yield* fs.fileExists('workspace-user.xml')) {
    return 'CORE_ALL';
  }
  if (yield* fs.fileExists('../workspace-user.xml')) {
    return 'CORE_PARTIAL';
  }
  if (yield* fs.fileExists('lwc.config.json')) {
    return 'STANDARD_LWC';
  }

  const packageInfo = parsePackageJson(yield* fs.readFileContent('package.json'));
  if (!packageInfo) {
    return 'UNKNOWN';
  }

  const allDeps = [...Object.keys(packageInfo.dependencies ?? {}), ...Object.keys(packageInfo.devDependencies ?? {})];
  if (packageInfo.lwc || allDeps.some(k => k.startsWith('@lwc/') || k === 'lwc')) {
    return 'STANDARD_LWC';
  }
  if (packageInfo.workspaces) {
    return 'MONOREPO';
  }
  return yield* fs.fileExists('lerna.json').pipe(
    Effect.map(exists => (exists ? ('MONOREPO' as const) : ('STANDARD' as const))),
    Effect.catchTag('UnknownError', ({ cause }) =>
      Console.error(`Error encountered while trying to detect workspace type: ${getMessageFromError(cause)}`).pipe(
        Effect.as('UNKNOWN' as const)
      )
    )
  );
});
