/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import coreFs from '@salesforce/core/fs';
import { FileChangePubSub, ProjectService } from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as PubSub from 'effect/PubSub';
import * as Stream from 'effect/Stream';
import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { ProjectFileWatcherLayer } from '../../../src/core/projectLayers.js';
import { ProjectServiceLayer } from '../../../src/core/projectService.js';
import { FileChangePubSubLayer } from '../../../src/vscode/changePubSubs.js';
import { WorkspaceServiceLayer } from '../../../src/vscode/workspaceService.js';
import { installVscodeFs } from '../support/vscodeFs.js';

const originalFs = coreFs.fs;
const graph = ProjectFileWatcherLayer.pipe(
  Layer.provideMerge(
    ProjectServiceLayer.pipe(Layer.provideMerge(Layer.mergeAll(WorkspaceServiceLayer, FileChangePubSubLayer)))
  )
);

it.each(['create', 'delete'] as const)(
  'updates project command visibility before publishing a root manifest %s event',
  async type => {
    vi.stubEnv('ESBUILD_PLATFORM', 'node');
    vi.stubEnv('FORCE_MEMFS', 'false');
    coreFs.setFs(coreFs.getVirtualFs());
    installVscodeFs(coreFs.fs.promises as typeof FsPromises);
    const directory = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'sf-project-watcher-'));
    const uri = URI.file(directory);
    const manifest = Utils.joinPath(uri, 'sfdx-project.json');
    Object.defineProperty(vscode.workspace, 'workspaceFolders', {
      configurable: true,
      value: [{ uri, name: 'project', index: 0 }]
    });
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
    const writeManifest = () =>
      vscode.workspace.fs.writeFile(
        manifest,
        new TextEncoder().encode(JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }] }))
      );
    const runtime = ManagedRuntime.make(graph);
    try {
      await vscode.workspace.fs.createDirectory(Utils.joinPath(uri, 'force-app'));
      if (type === 'delete') await writeManifest();
      await runtime.runPromise(
        Effect.gen(function* () {
          const project = yield* ProjectService;
          expect(yield* project.isSalesforceProject()).toBe(type === 'delete');
          const nextEvent = yield* Stream.toPull(project.projectConfigChanges);
          if (type === 'create') yield* Effect.promise(writeManifest);
          else yield* Effect.promise(() => vscode.workspace.fs.delete(manifest));
          vi.mocked(vscode.commands.executeCommand).mockClear();
          const event = { type, uri: manifest };
          yield* PubSub.publish(yield* FileChangePubSub, event);
          expect(yield* nextEvent).toEqual([event]);
          expect(vscode.commands.executeCommand).toHaveBeenCalledExactlyOnceWith(
            'setContext',
            'sf:project_opened',
            type === 'create'
          );
        }).pipe(Effect.scoped, Effect.timeout(Duration.seconds(2)))
      );
    } finally {
      await runtime.dispose();
      vi.restoreAllMocks();
      coreFs.setFs(originalFs);
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  }
);
