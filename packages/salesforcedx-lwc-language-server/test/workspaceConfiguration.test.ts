/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { normalizePath, type DirectoryEntry } from '@salesforce/salesforcedx-lightning-lsp-common';
import { DIR_STAT, FILE_STAT } from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import * as Effect from 'effect/Effect';
import { minimatch } from 'minimatch';
import { join, resolve } from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { LWCWorkspaceContext } from '../src/context/lwcContext';

const workspacePath = (...segments: string[]) => normalizePath(resolve('workspace', ...segments));
const workspaceRoot = workspacePath();
const typingsUri = 'vscode-extension:/salesforce/resources/sfdx/typings';
const declarations = ['lds.d.ts', 'messageservice.d.ts', 'apex.d.ts', 'engine.d.ts', 'schema.d.ts'];

const createFileSystem = (workspaceFiles: Record<string, string>, includeTypings = false) => {
  const files = new Map<string, string>([
    ...Object.entries(workspaceFiles).map(([file, content]): [string, string] => [workspacePath(file), content]),
    ...(includeTypings ? declarations.map((name): [string, string] => [`${typingsUri}/${name}`, `// ${name}`]) : [])
  ]);
  const stat = (file: string) => {
    const key = normalizePath(file);
    if (files.has(key)) return FILE_STAT;
    return [...files.keys()].some(candidate => candidate.startsWith(`${key}/`)) ? DIR_STAT : undefined;
  };
  const entriesIn = (directory: string) => {
    const prefix = `${normalizePath(directory)}/`;
    return [...files.keys()].filter(candidate => candidate.startsWith(prefix)).map(file => file.slice(prefix.length));
  };
  const findFiles = (pattern: string, basePathOrUri: string) => {
    const directory = basePathOrUri.startsWith('file:') ? URI.parse(basePathOrUri).fsPath : basePathOrUri;
    return entriesIn(directory)
      .filter(file => minimatch(file, pattern))
      .map(file => normalizePath(join(directory, file)));
  };
  const writeFile = (file: string, content: string) => {
    files.set(normalizePath(file), content);
  };
  const accessor = {
    setConnection: () => undefined,
    uriToNormalizedPath: (uri: string) => normalizePath(URI.parse(uri).fsPath),
    getFileContent: (file: string) => Promise.resolve(files.get(normalizePath(file))),
    getFileStat: (file: string) => Promise.resolve(stat(file)),
    fileExists: (file: string) => Promise.resolve(stat(file)?.exists ?? false),
    getDirectoryListing: (directory: string) => {
      const entries = new Map<string, DirectoryEntry>();
      entriesIn(directory).forEach(relative => {
        const [name, child] = relative.split('/');
        entries.set(name, {
          name,
          type: child ? 'directory' : 'file',
          uri: URI.file(join(directory, name)).toString()
        });
      });
      return Promise.resolve([...entries.values()]);
    },
    findFilesWithGlobAsync: (pattern: string, directory: string) => Promise.resolve(findFiles(pattern, directory)),
    updateFileContentEffect: (file: string, content: string) => Effect.sync(() => writeFile(file, content)),
    updateFileContent: (file: string, content: string) => {
      writeFile(file, content);
      return Promise.resolve();
    }
  } satisfies ConstructorParameters<typeof LWCWorkspaceContext>[1];
  return { accessor, files };
};

const registeredPackages = {
  'force-app/main/default/lwc/app/app.js': '',
  'utils/meta/lwc/tools/tools.js': '',
  'unregistered/lwc/stray/stray.js': ''
};
const packageDirectoryUris = ['force-app', 'utils'].map(directory => URI.file(workspacePath(directory)).toString());

describe('LWCWorkspaceContext workspace configuration', () => {
  it('creates and merges SFDX jsconfig files, preserves .forceignore, and copies typings', async () => {
    const firstConfig = workspacePath('force-app/main/default/lwc/jsconfig.json');
    const secondConfig = workspacePath('utils/meta/lwc/jsconfig.json');
    const { accessor, files } = createFileSystem(
      {
        ...registeredPackages,
        '.forceignore': '# existing rules\n\n**/custom\n',
        'utils/meta/lwc/jsconfig.json': JSON.stringify({
          compilerOptions: { target: 'es2017' },
          include: ['util/*.js', './old/.sfdx/typings/lwc/**/*.d.ts']
        })
      },
      true
    );
    const context = new LWCWorkspaceContext(workspaceRoot, accessor, undefined, {
      sfdxTypingsDir: typingsUri,
      packageDirectoryUris
    });
    context.initialize('SFDX');

    await context.configureProject();
    expect(JSON.parse(files.get(firstConfig) ?? '')).toEqual({
      compilerOptions: { experimentalDecorators: true, baseUrl: '.', paths: { 'c/*': ['*'] } },
      include: ['**/*', '../../../../.sfdx/typings/lwc/**/*.d.ts'],
      typeAcquisition: { include: ['jest'] }
    });
    expect(JSON.parse(files.get(secondConfig) ?? '')).toMatchObject({
      compilerOptions: { target: 'es2017', experimentalDecorators: true },
      include: ['util/*.js', '**/*', '../../../.sfdx/typings/lwc/**/*.d.ts']
    });
    expect(files.has(workspacePath('unregistered/lwc/jsconfig.json'))).toBe(false);
    expect(files.get(workspacePath('.forceignore'))).toBe(
      '# existing rules\n\n**/custom\n**/jsconfig.json\n**/.eslintrc.json'
    );
    for (const name of declarations) {
      expect(files.get(workspacePath('.sfdx/typings/lwc', name))).toBe(`// ${name}`);
    }

    const config = JSON.parse(files.get(secondConfig) ?? '') as Record<string, unknown>;
    const reformatted = JSON.stringify({ include: config.include, ...config }, null, 4);
    files.set(secondConfig, reformatted);
    await context.configureProject();
    expect(files.get(secondConfig)).toBe(reformatted);
  });

  it('does not generate a jsconfig beside an existing SFDX tsconfig', async () => {
    const { accessor, files } = createFileSystem({
      ...registeredPackages,
      'force-app/main/default/lwc/tsconfig.json': '{}'
    });
    const context = new LWCWorkspaceContext(workspaceRoot, accessor, undefined, { packageDirectoryUris });
    context.initialize('SFDX');
    await context.configureProject();
    expect(files.has(workspacePath('force-app/main/default/lwc/jsconfig.json'))).toBe(false);
    expect(files.has(workspacePath('utils/meta/lwc/jsconfig.json'))).toBe(true);
  });

  it('configures only first-root Core projects in CORE_ALL', async () => {
    const { accessor, files } = createFileSystem(
      {
        'first/modules/ui/lwc/app/app.js': '',
        'first/modules/jsconfig.json': '{"compilerOptions":{"old":true}}',
        'second/modules/ui/lwc/other/other.js': '',
        'second/modules/tsconfig.json': '{}',
        'otherRoot/third/modules/ui/lwc/third/third.js': ''
      },
      true
    );
    const roots = [workspaceRoot, workspacePath('otherRoot')];
    const context = new LWCWorkspaceContext(roots, accessor, undefined, { sfdxTypingsDir: typingsUri });
    context.initialize('CORE_ALL');
    await context.configureProject();

    expect(JSON.parse(files.get(workspacePath('first/modules/jsconfig.json')) ?? '')).toEqual({
      compilerOptions: { experimentalDecorators: true },
      include: ['**/*', '../../.vscode/typings/lwc/**/*.d.ts'],
      typeAcquisition: { include: ['jest'] }
    });
    expect(files.has(workspacePath('second/modules/jsconfig.json'))).toBe(false);
    expect(files.has(workspacePath('otherRoot/third/modules/jsconfig.json'))).toBe(false);
    expect(JSON.parse(files.get(workspacePath('core.code-workspace')) ?? '')).toMatchObject({
      folders: roots.map(path => ({ path }))
    });
    expect(JSON.parse(files.get(workspacePath('.vscode/settings.json')) ?? '')).toMatchObject({
      'eslint.workingDirectories': roots,
      'perforce.client': 'username-localhost-blt',
      'perforce.user': 'username',
      'perforce.port': 'ssl:host:port'
    });
    expect(files.get(workspacePath('.vscode/typings/lwc/engine.d.ts'))).toBe('// engine.d.ts');
    expect(await context.isFileInsideModulesRoots(workspacePath('first/modules/ui/lwc/app/app.js'))).toBe(true);
    expect(await context.isFileInsideModulesRoots(workspacePath('otherRoot/third/modules/ui/lwc/third/third.js'))).toBe(
      false
    );
  });

  it('configures each CORE_PARTIAL module root and skips a semantically identical jsconfig', async () => {
    const existingConfig = JSON.stringify(
      {
        typeAcquisition: { include: ['jest'] },
        include: ['**/*', '../../.vscode/typings/lwc/**/*.d.ts'],
        compilerOptions: { experimentalDecorators: true }
      },
      null,
      4
    );
    const { accessor, files } = createFileSystem(
      {
        'first/modules/ui/lwc/app/app.js': '',
        'first/modules/jsconfig.json': existingConfig,
        'second/modules/ui/lwc/other/other.js': ''
      },
      true
    );
    const context = new LWCWorkspaceContext([workspacePath('first'), workspacePath('second')], accessor, undefined, {
      sfdxTypingsDir: typingsUri
    });
    context.initialize('CORE_PARTIAL');
    await context.configureProject();

    expect(files.get(workspacePath('first/modules/jsconfig.json'))).toBe(existingConfig);
    expect(JSON.parse(files.get(workspacePath('second/modules/jsconfig.json')) ?? '')).toEqual(
      JSON.parse(existingConfig)
    );
    expect(files.has(workspacePath('first/.vscode/settings.json'))).toBe(true);
    expect(files.has(workspacePath('first/core.code-workspace'))).toBe(false);
    expect(files.get(workspacePath('.vscode/typings/lwc/lds.d.ts'))).toBe('// lds.d.ts');
    expect(await context.isFileInsideModulesRoots(workspacePath('second/modules/ui/lwc/other/other.js'))).toBe(true);
  });

  it('classifies Aura markup only inside registered package roots', async () => {
    const registered = 'force-app/main/default/aura/example/example.cmp';
    const unregistered = 'unregistered/aura/example/example.cmp';
    const unrelatedWorkspace = 'otherRoot/force-app/main/default/aura/example/example.cmp';
    const { accessor } = createFileSystem({
      ...registeredPackages,
      [registered]: '',
      [unregistered]: '',
      [unrelatedWorkspace]: ''
    });
    const context = new LWCWorkspaceContext([workspaceRoot, workspacePath('otherRoot')], accessor, undefined, {
      packageDirectoryUris
    });
    context.initialize('SFDX');

    await expect(
      context.isAuraMarkup(TextDocument.create(URI.file(workspacePath(registered)).toString(), 'html', 0, ''))
    ).resolves.toBe(true);
    await expect(
      context.isAuraMarkup(TextDocument.create(URI.file(workspacePath(unregistered)).toString(), 'html', 0, ''))
    ).resolves.toBe(false);
    await expect(
      context.isAuraMarkup(TextDocument.create(URI.file(workspacePath(unrelatedWorkspace)).toString(), 'html', 0, ''))
    ).resolves.toBe(false);
  });

  it('discovers standard LWC roots outside ignored directories without generating configs', async () => {
    const source = 'src/lwc/app/app.js';
    const ignored = 'node_modules/ignored/lwc/other/other.js';
    const { accessor, files } = createFileSystem({ [source]: '', [ignored]: '' });
    const context = new LWCWorkspaceContext(workspaceRoot, accessor);
    context.initialize('STANDARD_LWC');
    await context.configureProject();

    expect(await context.isFileInsideModulesRoots(workspacePath(source))).toBe(true);
    expect(await context.isFileInsideModulesRoots(workspacePath(ignored))).toBe(false);
    expect(files.has(workspacePath('src/lwc/jsconfig.json'))).toBe(false);
  });
});
