/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { fileSystem, path, runFileSystem } from '../utils/platform';

/** Salesforce CLI state folder name. Mirrors `Global.SF_STATE_FOLDER` from `@salesforce/core` without taking it as a runtime dep. */
const SF_STATE_FOLDER = '.sf';

/** Create a temporary empty workspace directory (no sfdx-project.json) for desktop tests */
export const createEmptyTestWorkspace = async (): Promise<string> =>
  fileSystem.makeTempDirectory({ prefix: 'vscode-e2e-empty-' }).pipe(runFileSystem);

const makeTestWorkspace = Effect.fn('makeTestWorkspace')(function* (orgAlias?: string) {
  const workspaceDir = yield* fileSystem.makeTempDirectory({ prefix: 'vscode-e2e-test-' });

  yield* Effect.all(
    {
      // Create sfdx-project.json
      project: fileSystem.writeFileString(
        path.join(workspaceDir, 'sfdx-project.json'),
        JSON.stringify(
          {
            packageDirectories: [{ path: 'force-app', default: true }],
            namespace: '',
            sfdcLoginUrl: 'https://login.salesforce.com',
            sourceApiVersion: '64.0'
          },
          null,
          2
        )
      ),
      source: fileSystem.makeDirectory(path.join(workspaceDir, 'force-app', 'main', 'default'), { recursive: true }),
      state: fileSystem.makeDirectory(path.join(workspaceDir, SF_STATE_FOLDER), { recursive: true }),
      // Match `sf project generate`'s default .forceignore so LWC create's scaffolded jest/config files
      // (which reference `@lwc/engine-dom`) are not deployed — deploying them fails metadata deploys.
      forceignore: fileSystem.writeFileString(
        path.join(workspaceDir, '.forceignore'),
        ['**/jsconfig.json', '**/.eslintrc.json', '**/__tests__/**', ''].join('\n')
      ),
      // Minimal scratch-def so `sf.org.create`'s FileSelector (glob `config/**/*-scratch-def.json`) finds a match.
      scratchDefinition: fileSystem.makeDirectory(path.join(workspaceDir, 'config'), { recursive: true }).pipe(
        Effect.flatMap(() =>
          fileSystem.writeFileString(
            path.join(workspaceDir, 'config', 'project-scratch-def.json'),
            JSON.stringify({ orgName: 'vscode e2e', edition: 'Developer' }, null, 2)
          )
        )
      )
    },
    { concurrency: 'unbounded' }
  );

  if (orgAlias !== undefined) {
    yield* fileSystem.writeFileString(
      path.join(workspaceDir, SF_STATE_FOLDER, 'config.json'),
      JSON.stringify(
        {
          'target-org': orgAlias
        },
        null,
        2
      )
    );
  }

  return workspaceDir;
});

/**
 * Create a temporary workspace directory with sfdx-project.json for desktop tests.
 * @param orgAlias If set, writes `.sf/config.json` with `target-org`. If omitted or `undefined`, no `config.json` (no default org).
 */
export const createTestWorkspace = (orgAlias?: string): Promise<string> =>
  makeTestWorkspace(orgAlias).pipe(runFileSystem);
