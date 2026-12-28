/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import coreFs from '@salesforce/core/fs';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { WebFileSystemProvider } from '../../../src/virtualFsProvider/webFileSystemProvider.js';
import { FsServiceLayer } from '../../../src/vscode/fsService.js';
import { WorkspaceServiceLayer } from '../../../src/vscode/workspaceService.js';
import { installVscodeFs } from './vscodeFs.js';

export const OrgCatalogFsTestLayer = Layer.mergeAll(FsServiceLayer, WorkspaceServiceLayer).pipe(
  Layer.provide(Layer.succeed(WebFileSystemProvider, { get: () => undefined }))
);

export const mountOrgCatalogWorkspace = Effect.fnUntraced(function* (backend: 'node' | 'memfs' = 'memfs') {
  const directory =
    backend === 'node'
      ? yield* Effect.acquireRelease(
          Effect.promise(() => mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'sf-v4-catalog-'))),
          path => Effect.promise(() => rm(path, { recursive: true, force: true }))
        )
      : '/v4-catalog-memory';
  const originalFs = coreFs.fs;
  const { workspaceFolders, textDocuments } = vscode.workspace;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      vi.restoreAllMocks();
      coreFs.setFs(originalFs);
      vi.unstubAllEnvs();
      Object.defineProperty(vscode.workspace, 'workspaceFolders', { value: workspaceFolders });
      Object.defineProperty(vscode.workspace, 'textDocuments', { value: textDocuments });
    })
  );
  vi.stubEnv('FORCE_MEMFS', backend === 'memfs' ? 'true' : 'false');
  vi.stubEnv('ESBUILD_PLATFORM', backend === 'memfs' ? 'web' : 'node');
  coreFs.setFs(coreFs.getVirtualFs());
  // SDK VirtualFs erases the common Node/memfs promise signatures; these operations support both.
  const fs = coreFs.fs.promises as typeof FsPromises;
  installVscodeFs(fs);
  if (backend === 'memfs') yield* Effect.promise(() => fs.mkdir(directory, { recursive: true }));
  const uri = backend === 'node' ? URI.file(directory) : URI.parse(`memfs:${directory}`);
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    configurable: true,
    value: [{ uri, name: 'catalog', index: 0 }]
  });
  Object.defineProperty(vscode.workspace, 'textDocuments', { configurable: true, value: [] });
  return { fs, uri };
});
