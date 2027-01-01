/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FsServiceError, type FsService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { FileType } from 'vscode';
import { URI } from 'vscode-uri';
import { detectWorkspaceType } from '../../src/detectWorkspaceTypeVscode';

const notFound = (operation: string, filePath: string) =>
  Effect.fail(
    new FsServiceError({ function: operation, filePath, cause: new Error('File not found'), message: 'File not found' })
  );

const workspaceFiles = (files: ReadonlyMap<string, string> = new Map()) => ({
  stat: vi.fn<FsService['Service']['stat']>(uri =>
    files.has(uri.toString())
      ? Effect.succeed({ type: FileType.File, ctime: 0, mtime: 0, size: 0 })
      : notFound('stat', uri.toString())
  ),
  readFile: vi.fn<FsService['Service']['readFile']>(uri => {
    const content = files.get(uri.toString());
    return content === undefined ? notFound('readFile', uri.toString()) : Effect.succeed(content);
  })
});

const run = (roots: string[], fs: ReturnType<typeof workspaceFiles>) =>
  Effect.runPromise(
    detectWorkspaceType(
      roots.map(root => URI.parse(root)),
      fs
    )
  );

describe('detectWorkspaceType', () => {
  it('returns UNKNOWN for empty workspaceRoots', async () => {
    expect(await run([], workspaceFiles())).toBe('UNKNOWN');
  });

  it('skips authority-only workspace URIs', async () => {
    const fs = workspaceFiles(new Map([['memfs://project/repo/sfdx-project.json', '{}']]));
    expect(await run(['memfs://preview', 'memfs://project/repo'], fs)).toBe('SFDX');
  });

  it('prefers sfdx-project.json to a workspace-user.xml at the same remote root', async () => {
    const fs = workspaceFiles(
      new Map([
        ['vscode-remote://host/repo/sfdx-project.json', '{}'],
        ['vscode-remote://host/repo/workspace-user.xml', '<workspace />']
      ])
    );
    expect(await run(['vscode-remote://host/repo'], fs)).toBe('SFDX');
  });

  it('reads package.json without changing the scheme, authority, or encoded workspace path', async () => {
    const fs = workspaceFiles(
      new Map([['memfs://preview/repo%5Cdemo/package.json', '{"devDependencies":{"@lwc/engine-dom":"1.0.0"}}']])
    );
    expect(await run(['memfs://preview/repo%5Cdemo'], fs)).toBe('STANDARD_LWC');
  });

  it('returns CORE_PARTIAL when all roots are CORE_PARTIAL', async () => {
    const fs = workspaceFiles(
      new Map([
        ['memfs://preview/repo/workspace-user.xml', '<workspace />'],
        ['vscode-remote://host/repo/workspace-user.xml', '<workspace />']
      ])
    );
    expect(await run(['memfs://preview/repo/a', 'vscode-remote://host/repo/b'], fs)).toBe('CORE_PARTIAL');
  });

  it.each([
    ['file:///d:/', 'file:///workspace-user.xml'],
    ['file://server/share/', 'file://server/workspace-user.xml']
  ])('does not probe a parent of file system root %s', async (root, markerOutsideRoot) => {
    const fs = workspaceFiles(new Map([[markerOutsideRoot, '<workspace />']]));
    expect(await run([root], fs)).toBe('UNKNOWN');
  });

  it('distinguishes roots with the same path but different authorities', async () => {
    const fs = workspaceFiles(
      new Map([
        ['vscode-remote://first/repo/workspace-user.xml', '<workspace />'],
        ['vscode-remote://second/repo/demo/sfdx-project.json', '{}']
      ])
    );
    expect(await run(['vscode-remote://first/repo/demo', 'vscode-remote://second/repo/demo'], fs)).toBe('UNKNOWN');
    expect(fs.stat.mock.calls.map(([uri]) => uri.toString())).toContain(
      'vscode-remote://second/repo/demo/sfdx-project.json'
    );
  });

  it('short-circuits on first non-CORE_PARTIAL root', async () => {
    const fs = workspaceFiles();
    expect(await run(['memfs://first/repo', 'memfs://second/repo'], fs)).toBe('UNKNOWN');
    expect(fs.stat.mock.calls.map(([uri]) => uri.toString())).not.toContain('memfs://second/repo/sfdx-project.json');
  });
});
