/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { normalizePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import {
  buildSfdxContentMap,
  DIR_STAT,
  FILE_STAT,
  getSfdxWorkspaceRelativePaths,
  SFDX_WORKSPACE_ROOT,
  sfdxFileSystemAccessor
} from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import * as Effect from 'effect/Effect';
import { join } from 'node:path';
import type { Connection } from 'vscode-languageserver';
import { URI } from 'vscode-uri';

import {
  type Tag,
  createTag,
  createTagFromFile,
  getClassMembers,
  getPublicAttributes,
  getTagRange,
  getTagUri,
  getTagLocation,
  getAllLocations,
  getTagName,
  getLwcTypingsName,
  getAuraName,
  getLwcName,
  getAttribute,
  getAttributeDocs,
  getTagDescription,
  findClassMember,
  getClassMemberLocation
} from '../src/tag';
import { createMockWorkspaceFindFilesConnection } from './mockWorkspaceFindFiles';

const contentMap = buildSfdxContentMap();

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
});

describe('Tag', () => {
  const filepath = join(SFDX_WORKSPACE_ROOT, 'javascript', '__tests__', 'fixtures', 'metadata.js');

  describe('.new', () => {
    it('returns a new Tag', async () => {
      const tag = await Effect.runPromise(createTag({ file: filepath }));
      expect(tag?.file).toEqual(filepath);
    });

    it('uses the file modification time when no update time is supplied', async () => {
      vi.mocked(sfdxFileSystemAccessor.getFileStat).mockResolvedValueOnce(FILE_STAT);
      const tag = await Effect.runPromise(createTag({ file: filepath }, sfdxFileSystemAccessor));
      expect(tag.updatedAt).toEqual(new Date(FILE_STAT.mtime));
    });
  });

  describe('markup names', () => {
    it.each([
      ['foo2Bar', 'c-foo2-bar'],
      ['todoItem', 'c-todo-item'],
      ['my_component', 'c-my_component'],
      ['myComp_name', 'c-my-comp_name'],
      ['myURLValue', 'c-my-u-r-l-value']
    ])('maps %s to LWC name %s', async (name, expected) => {
      const tag = await Effect.runPromise(createTag({ file: join('lwc', name, `${name}.js`) }));
      expect(getLwcName(tag)).toBe(expected);
    });

    it.each([
      ['todo_item', 'c:todoItem'],
      ['foo_2_bar', 'c:foo2Bar'],
      ['myComponent', 'c:myComponent'],
      ['myURLValue', 'c:myURLValue']
    ])('maps %s to Aura name %s', async (name, expected) => {
      const tag = await Effect.runPromise(createTag({ file: join('lwc', name, `${name}.js`) }));
      expect(getAuraName(tag)).toBe(expected);
    });
  });

  describe('.fromFile', () => {
    it('creates a tag from a lwc .js file', async () => {
      const tag: Tag | null = await createTagFromFile(filepath, sfdxFileSystemAccessor);

      expect(tag?.file).toEqual(filepath);
      expect(tag?.metadata.decorators);
      expect(tag?.metadata.doc);
      expect(tag?.metadata.classMembers);
    });
  });

  describe('instance methods', () => {
    let tag: Tag | null;

    beforeEach(async () => {
      tag = await createTagFromFile(filepath, sfdxFileSystemAccessor);
    });

    describe('#classMembers', () => {
      it('returns methods, properties, attributes. Everything defined on the component', () => {
        expect(getClassMembers(tag!).length).toBeGreaterThan(0);
        expect(getClassMembers(tag!)[0].name).toBe('todo');
        expect(getClassMembers(tag!)[0].type).toBe('property');
      });
    });

    describe('#classMember', () => {
      it('returns a classMember of a Tag by name', () => {
        expect(findClassMember(tag!, 'todo')).not.toBeNull();
        expect(findClassMember(tag!, 'index')).not.toBeNull();
        expect(findClassMember(tag!, 'foo')).toBeNull();
      });
    });

    describe('#classMemberLocation', () => {
      it('returns a classMember of a Tag by name', () => {
        const location = getClassMemberLocation(tag!, 'todo');
        expect(location?.uri).toContain('metadata.js');
        expect(location?.range.start.line).toBe(9);
        expect(location?.range.start.character).toBe(4);

        expect(getClassMemberLocation(tag!, 'index')?.uri).toContain('metadata.js');
        expect(getClassMemberLocation(tag!, 'foo')).toBeNull();
      });
    });

    describe('#publicAttributes', () => {
      it('returns the public attributes', async () => {
        expect(getPublicAttributes(tag!)[0].decorator);
        expect(getPublicAttributes(tag!)[0].detail);
        expect(getPublicAttributes(tag!)[0].location);
      });
    });

    describe('#range', () => {
      it('returns a range for the component', () => {
        const range = {
          end: { character: 1, line: 79 },
          start: { character: 0, line: 7 }
        };
        expect(getTagRange(tag!)).toEqual(range);
      });
    });

    describe('#location', () => {
      it('returns a location for the component', () => {
        const location = {
          range: getTagRange(tag!),
          uri: getTagUri(tag!, sfdxFileSystemAccessor)
        };
        expect(getTagLocation(tag!, sfdxFileSystemAccessor)).toEqual(location);
      });
    });

    describe('#allLocations', () => {
      it('returns multiple files if present', async () => {
        const allLocations = await Effect.runPromise(getAllLocations(tag!, sfdxFileSystemAccessor));
        // At least .js + .html + .css (length can vary on Windows due to path normalization)
        expect(allLocations.length).toBeGreaterThanOrEqual(3);
        const uris = allLocations.map(loc => loc.uri);
        expect(uris.some(u => u.includes('metadata.js'))).toBe(true);
        expect(uris.some(u => u.includes('metadata.html'))).toBe(true);
        expect(uris.some(u => u.includes('metadata.css'))).toBe(true);
      });
    });

    describe('#name', () => {
      it('returns the filename for the component', () => {
        expect(getTagName(tag!)).toBe('metadata');
      });
    });

    describe('#lwcTypingsName', () => {
      it('returns the lwc import name for the component', () => {
        expect(getLwcTypingsName(tag!)).toBe('c/metadata');
      });
    });

    describe('#auraName', () => {
      it('returns the name for the lwc component when referenced in an aura component', () => {
        expect(getAuraName(tag!)).toBe('c:metadata');
      });
    });

    describe('#lwcName', () => {
      it('returns the name for the component when referenced in another lwc component', () => {
        expect(getLwcName(tag!)).toBe('c-metadata');
      });
    });

    describe('#attribute', () => {
      it('finds the attribute by name', () => {
        expect(getAttribute(tag!, 'index'));
      });

      it('returns null when not found', () => {
        expect(getAttribute(tag!, 'foo')).toBeNull();
      });
    });

    describe('#attributeDocs', () => {
      it('returns public attributes formatted in markdown', () => {
        const attributeDocs = `### Attributes
- **todo**
- **index**
- **initialized-as-api-number**
- **index-same-line**
- **initialized-with-imported-val**
- **arr-of-stuff**
- **string-val**
- **callback**
- **foo-null**
- **super-complex**`;

        expect(getAttributeDocs(tag!)).toEqual(attributeDocs);
      });
    });

    describe('#methodDocs', () => {
      it('returns `api` method docs formatted in markdown', () => {
        const attributeDocs = `### Attributes
- **todo**
- **index**
- **initialized-as-api-number**
- **index-same-line**
- **initialized-with-imported-val**
- **arr-of-stuff**
- **string-val**
- **callback**
- **foo-null**
- **super-complex**`;

        expect(getAttributeDocs(tag!)).toEqual(attributeDocs);
      });
    });

    describe('#description', () => {
      it("return markdown of component's documentation", () => {
        const description = `Foo doc
### Attributes
- **todo**
- **index**
- **initialized-as-api-number**
- **index-same-line**
- **initialized-with-imported-val**
- **arr-of-stuff**
- **string-val**
- **callback**
- **foo-null**
- **super-complex**
### Methods
- **apiMethod()**`;
        expect(getTagDescription(tag!)).toEqual(description);
      });
    });
  });

  describe('handling malformed Tag', () => {
    /**
     * TODO: With the outdated version of the lwc compiler, the NavigationMixin
     * isn't being compiled correctly. This test should be updated after upgrading.
     */

    const fileWithErrors = join(SFDX_WORKSPACE_ROOT, 'javascript', '__tests__', 'fixtures', 'navmetadata.js');

    it('does not throw an error when finding a class member location without class members', async () => {
      const tag: Tag | null = await createTagFromFile(fileWithErrors, sfdxFileSystemAccessor);
      expect(tag).not.toBeNull();
      expect(() => getClassMemberLocation(tag!, 'account')).not.toThrow();
    });
  });
});
