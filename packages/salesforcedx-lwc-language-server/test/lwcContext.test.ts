/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { normalizePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import { type WorkspaceFindFilesParams } from '@salesforce/salesforcedx-lightning-lsp-common/lspCustomRequests';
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
import { join, resolve } from 'node:path';
import {
  ApplyWorkspaceEditRequest,
  TextDocumentEdit,
  type ApplyWorkspaceEditParams,
  type Connection
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { LWCWorkspaceContext } from '../src/context/lwcContext';
import { createMockWorkspaceFindFilesConnection, sfdxPackageDirectoryUris } from './mockWorkspaceFindFiles';

const contentMap = buildSfdxContentMap();
const options = { packageDirectoryUris: sfdxPackageDirectoryUris };
const findFilesConnection = createMockWorkspaceFindFilesConnection(
  SFDX_WORKSPACE_ROOT,
  getSfdxWorkspaceRelativePaths()
);
const connection = {
  sendRequest: (request: string | { method: string }, params: ApplyWorkspaceEditParams | WorkspaceFindFilesParams) => {
    const method = typeof request === 'string' ? request : request.method;
    if (method === ApplyWorkspaceEditRequest.method && 'edit' in params) {
      params.edit.documentChanges?.filter(TextDocumentEdit.is).forEach(change => {
        const key = sfdxFileSystemAccessor.uriToNormalizedPath(change.textDocument.uri);
        contentMap.set(key, change.edits.map(edit => edit.newText).join(''));
      });
      return Promise.resolve({ applied: true });
    }
    return findFilesConnection.sendRequest(method, params as WorkspaceFindFilesParams);
  }
} as Connection;

beforeAll(() => {
  sfdxFileSystemAccessor.setWorkspaceFolderUris([URI.file(SFDX_WORKSPACE_ROOT).toString()]);
  sfdxFileSystemAccessor.setConnection(connection);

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
  vi.spyOn(sfdxFileSystemAccessor, 'deleteFile').mockImplementation((pathOrUri: string) => {
    contentMap.delete(normalizePath(pathOrUri));
    return Promise.resolve();
  });
});

describe('LWCWorkspaceContext', () => {
  it.each(['lwc', 'aura'] as const)('discovers the other namespace when the %s search fails', async namespace => {
    const sendRequest = findFilesConnection.sendRequest;
    const search = vi
      .spyOn(findFilesConnection, 'sendRequest')
      .mockImplementation((method, params) =>
        params.pattern?.includes(namespace) ? Promise.resolve({ error: 'Search failed' }) : sendRequest(method, params)
      );
    try {
      const context = new LWCWorkspaceContext(SFDX_WORKSPACE_ROOT, sfdxFileSystemAccessor, undefined, options);
      context.initialize('SFDX');
      const lwcFile = join(FORCE_APP_ROOT, 'lwc', 'hello_world', 'hello_world.js');
      const auraDocument = await readAsTextDocument(
        join(FORCE_APP_ROOT, 'aura', 'wireLdsCmp', 'wireLdsCmp.cmp'),
        sfdxFileSystemAccessor
      );

      expect(await context.isFileInsideModulesRoots(lwcFile)).toBe(namespace !== 'lwc');
      expect(await context.isAuraMarkup(auraDocument)).toBe(namespace !== 'aura');
    } finally {
      search.mockRestore();
    }
  });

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
    context.connection = connection;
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
    context.connection = connection;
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
