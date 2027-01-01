/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { normalizePath, type NormalizedPath } from '@salesforce/salesforcedx-lightning-lsp-common';
import {
  buildSfdxContentMap,
  DIR_STAT,
  FILE_STAT,
  FORCE_APP_ROOT,
  getSfdxWorkspaceRelativePaths,
  readAsTextDocument,
  REGISTERED_EMPTY_FOLDER_ROOT,
  SFDX_WORKSPACE_ROOT,
  sfdxFileSystemAccessor,
  UTILS_ROOT
} from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import { minimatch } from 'minimatch';
import { join, resolve } from 'node:path';
import { type Connection } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { LWCWorkspaceContext } from '../src/context/lwcContext';
import { createMockWorkspaceFindFilesConnection, sfdxPackageDirectoryUris } from './mockWorkspaceFindFiles';

const contentMap = buildSfdxContentMap();
const options = { packageDirectoryUris: sfdxPackageDirectoryUris };

beforeAll(() => {
  sfdxFileSystemAccessor.setWorkspaceFolderUris([URI.file(SFDX_WORKSPACE_ROOT).toString()]);
  sfdxFileSystemAccessor.setConnection(
    createMockWorkspaceFindFilesConnection(SFDX_WORKSPACE_ROOT, getSfdxWorkspaceRelativePaths()) as Connection
  );

  vi.spyOn(sfdxFileSystemAccessor, 'getFileStat').mockImplementation((uri: string) => {
    const key = normalizePath(uri);
    if (contentMap.has(key)) return Promise.resolve(FILE_STAT);
    const prefix = `${key}/`;
    for (const k of contentMap.keys()) {
      if (k.startsWith(prefix)) return Promise.resolve(DIR_STAT);
    }
    return Promise.resolve(undefined);
  });
  vi.spyOn(sfdxFileSystemAccessor, 'getFileContent').mockImplementation((uri: string) =>
    Promise.resolve(contentMap.get(normalizePath(uri)))
  );
  vi.spyOn(sfdxFileSystemAccessor, 'updateFileContent').mockImplementation((uri: string, content: string) => {
    contentMap.set(normalizePath(uri), content);
    return Promise.resolve();
  });
  vi.spyOn(sfdxFileSystemAccessor, 'deleteFile').mockImplementation((pathOrUri: string) => {
    contentMap.delete(normalizePath(pathOrUri));
    return Promise.resolve();
  });
  vi.spyOn(sfdxFileSystemAccessor, 'findFilesWithGlobAsync').mockImplementation((pattern, basePath) => {
    const base = basePath.startsWith('file:')
      ? sfdxFileSystemAccessor.uriToNormalizedPath(basePath)
      : normalizePath(basePath);
    const prefix = `${base}/`;
    const results: NormalizedPath[] = [];
    for (const key of contentMap.keys()) {
      if (key.startsWith(prefix)) {
        const relative = key.slice(prefix.length);
        if (minimatch(relative, pattern)) {
          results.push(key as NormalizedPath);
        }
      }
    }
    return Promise.resolve(results);
  });
});

describe('LWCWorkspaceContext', () => {
  it('isLWCJavascript()', async () => {
    const context = new LWCWorkspaceContext([SFDX_WORKSPACE_ROOT], sfdxFileSystemAccessor, undefined, options);
    context.initialize('SFDX');

    // lwc .js
    let document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.js'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCJavascript(document)).toBeTruthy();

    // lwc .htm
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.html'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCJavascript(document)).toBeFalsy();

    // aura cmps
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'aura', 'helloWorldApp', 'helloWorldApp.app'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCJavascript(document)).toBeFalsy();

    // .js outside namespace roots
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'aura', 'todoApp', 'randomJsInAuraFolder.js'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCJavascript(document)).toBeFalsy();

    // lwc .js in utils
    document = await readAsTextDocument(join(UTILS_ROOT, 'lwc', 'todo_util', 'todo_util.js'), sfdxFileSystemAccessor);
    expect(await context.isLWCJavascript(document)).toBeTruthy();
  });

  it('isInsideModulesRoots()', async () => {
    const context = new LWCWorkspaceContext([SFDX_WORKSPACE_ROOT], sfdxFileSystemAccessor, undefined, options);
    context.initialize('SFDX');

    let document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.js'),
      sfdxFileSystemAccessor
    );
    expect(await context.isInsideModulesRoots(document)).toBeTruthy();

    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'aura', 'helloWorldApp', 'helloWorldApp.app'),
      sfdxFileSystemAccessor
    );
    expect(await context.isInsideModulesRoots(document)).toBeFalsy();

    document = await readAsTextDocument(join(UTILS_ROOT, 'lwc', 'todo_util', 'todo_util.js'), sfdxFileSystemAccessor);
    expect(await context.isInsideModulesRoots(document)).toBeTruthy();
  });

  it('isLWCTemplate()', async () => {
    const context = new LWCWorkspaceContext([SFDX_WORKSPACE_ROOT], sfdxFileSystemAccessor, undefined, options);
    context.initialize('SFDX');

    // .js is not a template
    let document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.js'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCTemplate(document)).toBeFalsy();

    // .html is a template
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.html'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCTemplate(document)).toBeTruthy();

    // aura cmps are not a template (sfdx assigns the 'html' language id to aura components)
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'aura', 'helloWorldApp', 'helloWorldApp.app'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCTemplate(document)).toBeFalsy();

    // html outside namespace roots is not a template
    document = await readAsTextDocument(
      join(FORCE_APP_ROOT, 'aura', 'todoApp', 'randomHtmlInAuraFolder.html'),
      sfdxFileSystemAccessor
    );
    expect(await context.isLWCTemplate(document)).toBeFalsy();

    // .html in utils folder is a template
    document = await readAsTextDocument(join(UTILS_ROOT, 'lwc', 'todo_util', 'todo_util.html'), sfdxFileSystemAccessor);
    expect(await context.isLWCTemplate(document)).toBeTruthy();
  });

  it('configureProjectForTs()', async () => {
    const context = new LWCWorkspaceContext([SFDX_WORKSPACE_ROOT], sfdxFileSystemAccessor, undefined, options);
    context.initialize('SFDX');
    context.connection = {
      sendRequest: vi.fn().mockResolvedValue({ applied: true })
    } as unknown as Connection;
    const baseTsconfigPathForceApp = resolve(join(SFDX_WORKSPACE_ROOT, '.sfdx', 'tsconfig.sfdx.json'));
    const tsconfigPathForceApp = resolve(join(FORCE_APP_ROOT, 'lwc', 'tsconfig.json'));
    const tsconfigPathUtils = resolve(join(UTILS_ROOT, 'lwc', 'tsconfig.json'));
    const tsconfigPathRegisteredEmpty = resolve(join(REGISTERED_EMPTY_FOLDER_ROOT, 'lwc', 'tsconfig.json'));
    const forceignorePath = resolve(join(SFDX_WORKSPACE_ROOT, '.forceignore'));

    // configure and verify typings/jsconfig after configuration:
    await context.configureProjectForTs();

    // verify forceignore
    const forceignoreBuffer = await sfdxFileSystemAccessor.getFileContent(forceignorePath);
    if (!forceignoreBuffer) {
      throw new Error('Forceignore file not found');
    }
    const forceignoreContent = Buffer.from(forceignoreBuffer).toString('utf8');
    expect(forceignoreContent).toContain('**/tsconfig.json');
    expect(forceignoreContent).toContain('**/*.ts');

    // verify tsconfig.sfdx.json
    const baseTsConfigBuffer = await sfdxFileSystemAccessor.getFileContent(baseTsconfigPathForceApp);
    if (!baseTsConfigBuffer) {
      throw new Error('Base tsconfig file not found');
    }
    const baseTsConfigForceAppContent = JSON.parse(baseTsConfigBuffer) as Record<string, unknown>;
    expect(baseTsConfigForceAppContent).toEqual({
      compilerOptions: {
        module: 'NodeNext',
        skipLibCheck: true,
        target: 'ESNext',
        paths: {
          'c/*': []
        }
      }
    });

    // Verify the generated configs use paths relative to each module directory.
    for (const [tsconfigPath, relativeWorkspaceRoot] of [
      [tsconfigPathForceApp, '../../../..'],
      [tsconfigPathUtils, '../../..'],
      [tsconfigPathRegisteredEmpty, '../../..']
    ]) {
      const tsconfigContent = await sfdxFileSystemAccessor.getFileContent(tsconfigPath);
      if (!tsconfigContent) {
        throw new Error(`Tsconfig file not found: ${tsconfigPath}`);
      }
      expect(JSON.parse(tsconfigContent)).toEqual({
        extends: `${relativeWorkspaceRoot}/.sfdx/tsconfig.sfdx.json`,
        include: ['**/*.ts', `${relativeWorkspaceRoot}/.sfdx/typings/lwc/**/*.d.ts`],
        exclude: ['**/__tests__/**']
      });
    }

    // clean up artifacts
    await sfdxFileSystemAccessor.deleteFile(baseTsconfigPathForceApp);
    await sfdxFileSystemAccessor.deleteFile(tsconfigPathForceApp);
    await sfdxFileSystemAccessor.deleteFile(tsconfigPathUtils);
    await sfdxFileSystemAccessor.deleteFile(tsconfigPathRegisteredEmpty);
    await sfdxFileSystemAccessor.deleteFile(forceignorePath);
  });

  it('configureProjectForTs() should not overwrite existing tsconfig.json', async () => {
    const context = new LWCWorkspaceContext([SFDX_WORKSPACE_ROOT], sfdxFileSystemAccessor, undefined, options);
    context.initialize('SFDX');
    context.connection = {
      sendRequest: vi.fn().mockResolvedValue({ applied: true })
    } as unknown as Connection;
    const tsconfigPathForceApp = resolve(join(FORCE_APP_ROOT, 'lwc', 'tsconfig.json'));

    // Create a custom tsconfig.json before running configureProjectForTs
    const customTsConfig = {
      extends: '../../../../.sfdx/tsconfig.sfdx.json',
      files: ['../../../../node_modules/@salesforce/lightning-types/dist/index.d.ts'],
      include: ['**/*.ts', '../../../../.sfdx/typings/lwc/**/*.d.ts', '../../../../types/**/*.d.ts'],
      exclude: ['**/__tests__/**'],
      compilerOptions: {
        module: 'ES2022',
        target: 'ES2022',
        experimentalDecorators: false,
        useDefineForClassFields: true
      }
    };
    await sfdxFileSystemAccessor.updateFileContent(tsconfigPathForceApp, JSON.stringify(customTsConfig, null, 2));

    // Run configureProjectForTs
    await context.configureProjectForTs();

    // Verify the custom tsconfig.json was NOT overwritten
    const tsconfigBuffer = await sfdxFileSystemAccessor.getFileContent(tsconfigPathForceApp);
    if (!tsconfigBuffer) {
      throw new Error('Tsconfig file not found');
    }
    const tsconfigContent = JSON.parse(Buffer.from(tsconfigBuffer).toString('utf8')) as Record<string, unknown>;
    expect(tsconfigContent).toEqual(customTsConfig);

    // Clean up artifacts
    await sfdxFileSystemAccessor.deleteFile(resolve(join(SFDX_WORKSPACE_ROOT, '.sfdx', 'tsconfig.sfdx.json')));
    await sfdxFileSystemAccessor.deleteFile(tsconfigPathForceApp);
    await sfdxFileSystemAccessor.deleteFile(resolve(join(UTILS_ROOT, 'lwc', 'tsconfig.json')));
    await sfdxFileSystemAccessor.deleteFile(resolve(join(REGISTERED_EMPTY_FOLDER_ROOT, 'lwc', 'tsconfig.json')));
    await sfdxFileSystemAccessor.deleteFile(resolve(join(SFDX_WORKSPACE_ROOT, '.forceignore')));
  });
});
