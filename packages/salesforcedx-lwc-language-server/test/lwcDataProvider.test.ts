/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
// Mock JSON imports using fs.readFileSync since Jest cannot directly import JSON files
vi.mock('../src/resources/transformed-lwc-standard.json', () => {
  const fs = require('node:fs') as typeof nodeFs;
  const pathModule = require('node:path') as typeof path;
  // Find package root (lwc-language-server)
  let current = __dirname;
  while (!fs.existsSync(pathModule.join(current, 'package.json'))) {
    const parent = pathModule.resolve(current, '..');
    if (parent === current) break;
    current = parent;
  }
  const filePath = pathModule.join(current, 'src', 'resources', 'transformed-lwc-standard.json');
  const content = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  // JSON imports in TypeScript are treated as default exports
  return { default: content, ...content };
});

import { normalizePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import {
  getSfdxWorkspaceRelativePaths,
  SFDX_WORKSPACE_ROOT,
  SFDX_WORKSPACE_STRUCTURE,
  sfdxFileSystemAccessor
} from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import * as Effect from 'effect/Effect';
import type * as nodeFs from 'node:fs';
import * as path from 'node:path';
import type { Connection } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import ComponentIndexer from '../src/componentIndexer';
import { type DataProviderAttributes, LWCDataProvider } from '../src/lwcDataProvider';
import { type TagAttrs, createTag, getTagName } from '../src/tag';
import { createMockWorkspaceFindFilesConnection } from './mockWorkspaceFindFiles';

// Discovery via workspace/findFiles (no server-side cache)
sfdxFileSystemAccessor.setWorkspaceFolderUris([URI.file(SFDX_WORKSPACE_ROOT).toString()]);
sfdxFileSystemAccessor.setConnection(
  createMockWorkspaceFindFilesConnection(SFDX_WORKSPACE_ROOT, getSfdxWorkspaceRelativePaths()) as Connection
);

// LspFileSystemAccessor has no LSP read/stat in tests, so init() would exit early (fileExists(sfdx-project.json))
// and createTagFromFile would get no content. Mock stat/content from SFDX_WORKSPACE_STRUCTURE so discovery works.
const contentByPath: Record<string, string> = {};
for (const [rel, content] of Object.entries(SFDX_WORKSPACE_STRUCTURE)) {
  contentByPath[normalizePath(path.join(SFDX_WORKSPACE_ROOT, rel.replaceAll('\\', '/')))] = content as string;
}
const fileStat = {
  type: 'file' as const,
  exists: true,
  ctime: 0,
  mtime: 0,
  size: 0
};

beforeAll(() => {
  vi.spyOn(sfdxFileSystemAccessor, 'getFileStat').mockImplementation((uri: string) => {
    const key = normalizePath(uri);
    return Promise.resolve(key in contentByPath ? fileStat : undefined);
  });
  vi.spyOn(sfdxFileSystemAccessor, 'getFileContent').mockImplementation((uri: string) => {
    const key = normalizePath(uri);
    return Promise.resolve(contentByPath[key]);
  });
  vi.spyOn(sfdxFileSystemAccessor, 'updateFileContent').mockImplementation((uri: string, content: string) => {
    contentByPath[normalizePath(uri)] = content;
    return Promise.resolve();
  });
});

const componentIndexer: ComponentIndexer = new ComponentIndexer({
  workspaceRoot: SFDX_WORKSPACE_ROOT,
  fileSystemAccessor: sfdxFileSystemAccessor
});
const attributes: DataProviderAttributes = {
  indexer: componentIndexer
};
const provider = new LWCDataProvider(attributes);

beforeEach(async () => {
  await componentIndexer.init();
});

describe('provideValues()', () => {
  it('should return a list of values', () => {
    const values = provider.provideValues();
    const names = values.map(value => value.name);
    expect(values.length).toBeGreaterThan(0);
    // Values come from disk-discovered components (e.g. todo_item has @api todo, sameLine, nextLine)
    expect(names).toContain('todo');
    expect(names).toContain('sameLine');
  });

  it('should validate an empty array is returned when tag.classMembers is undefined', async () => {
    // The setting of the TagAttrs's file property needs to be delayed. It needs to be undefined
    // when passed into the ctor(), and then we'll manually set it afterwards.
    const tagAttrs: TagAttrs = {
      file: undefined,
      metadata: {
        decorators: [],
        exports: []
      },
      updatedAt: undefined
    };
    const tag = await Effect.runPromise(createTag(tagAttrs));
    tag.file = 'path/to/some-file';

    const componentIndexr = new ComponentIndexer({
      workspaceRoot: SFDX_WORKSPACE_ROOT,
      fileSystemAccessor: sfdxFileSystemAccessor
    });
    componentIndexr.tags.set(getTagName(tag), tag);

    const providr = new LWCDataProvider({
      indexer: componentIndexr
    });

    const values = providr.provideValues();
    expect(values).toEqual([]);
  });
});

describe('provideAttributes()', () => {
  it('should return a set list of attributes for template tag', () => {
    const attributs = provider.provideAttributes('template');
    expect(attributs.length).toBeGreaterThan(0);
    expect(attributs).toHaveLength(9);
    expect(attributs[0].name).toBe('for:each');
    expect(attributs[1].name).toBe('for:item');
    expect(attributs[2].name).toBe('for:index');
    expect(attributs[3].name).toBe('if:true');
    expect(attributs[4].name).toBe('if:false');
    expect(attributs[5].name).toBe('lwc:if');
    expect(attributs[6].name).toBe('lwc:elseif');
    expect(attributs[7].name).toBe('lwc:else');
    expect(attributs[8].name).toBe('iterator:it');
  });
});
