/*
 * Copyright (c) 2025, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as tsParser from '@typescript-eslint/parser';
import { RuleTester } from '@typescript-eslint/rule-tester';
import { TSESLint } from '@typescript-eslint/utils';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { vi } from 'vitest';
import { noUnusedI18nMessages } from '../src/noUnusedI18nMessages';

vi.mock(import('@typescript-eslint/parser'), { spy: true });

const ruleTester = new RuleTester();

const fixturesDir = path.join(__dirname, 'fixtures', 'no-unused-i18n');
const i18nPath = path.join(fixturesDir, 'src', 'messages', 'i18n.ts');

const soqlFixturesDir = path.join(__dirname, 'fixtures', 'no-unused-i18n-soql');
const soqlQueryBuilderI18nPath = path.join(
  soqlFixturesDir,
  'src',
  'soql-builder-ui',
  'modules',
  'querybuilder',
  'messages',
  'i18n.ts'
);

ruleTester.run('no-unused-i18n-messages', noUnusedI18nMessages, {
  valid: [
    {
      name: 'non-i18n file is ignored',
      code: `export const messages = { unused: 'x' } as const;`,
      filename: path.join(fixturesDir, 'src', 'other.ts')
    },
    {
      name: 'all keys used - no report',
      code: `export const messages = {
        used_in_code: 'a',
        used_in_package_nls: 'b',
        used_in_test: 'c',
        used_via_coerce: 'd',
        used_via_literal: 'e',
        used_via_messages_prop: 'f',
        ApexClass: 'g'
      } as const;`,
      filename: i18nPath
    },
    {
      name: 'allowList excludes key from report',
      code: `export const messages = {
        unused_key: 'x',
        used_in_code: 'a'
      } as const;`,
      filename: i18nPath,
      options: [{ allowList: ['unused_key'] }]
    },
    {
      name: 'SOQL querybuilder: key referenced only in LWC html is not unused',
      code: `export const messages = {
        only_in_html: 'Shown only in LWC template',
        used_via_literal: 'Referenced from TS literal'
      } as const;`,
      filename: soqlQueryBuilderI18nPath
    }
  ],
  invalid: [
    {
      name: 'reports unused key',
      code: `export const messages = {
        used_in_code: 'a',
        unused_key: 'Never referenced'
      } as const;`,
      filename: i18nPath,
      errors: [
        {
          messageId: 'unused',
          data: { key: 'unused_key' }
        }
      ]
    },
    {
      name: 'reports multiple unused keys',
      code: `export const messages = {
        used_in_code: 'a',
        unused_one: 'x',
        unused_two: 'y'
      } as const;`,
      filename: i18nPath,
      errors: [
        { messageId: 'unused', data: { key: 'unused_one' } },
        { messageId: 'unused', data: { key: 'unused_two' } }
      ]
    },
    {
      name: 'declaration is not counted as reference - quoted key only in messages object',
      code: `export const messages = {
        used_in_code: 'a',
        'quoted_unused_key': 'value'
      } as const;`,
      filename: i18nPath,
      errors: [{ messageId: 'unused', data: { key: 'quoted_unused_key' } }]
    },
    {
      name: 'allowList entry that does not exist in messages is reported',
      code: `export const messages = {
        used_in_code: 'a'
      } as const;`,
      filename: i18nPath,
      options: [{ allowList: ['nonexistent_key'] }],
      errors: [{ messageId: 'invalidAllowListEntry', data: { key: 'nonexistent_key' } }]
    }
  ]
});

describe('linting catalogs in the same package', () => {
  const catalog = 'src/messages/i18n.ts';
  const queryBuilderCatalog = 'src/soql-builder-ui/modules/querybuilder/messages/i18n.ts';
  let directory: string;
  let linter: TSESLint.Linter;

  const write = (filename: string, source: string): void => {
    const absolutePath = path.join(directory, filename);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, source);
  };

  const lint = (filename: string, source: string, allowList: string[] = []): TSESLint.Linter.LintMessage[] =>
    linter.verify(
      source,
      [
        {
          files: ['**/*.ts'],
          languageOptions: { parser: tsParser },
          plugins: { local: { rules: { 'no-unused-i18n-messages': noUnusedI18nMessages } } },
          rules: { 'local/no-unused-i18n-messages': ['error', { allowList }] }
        }
      ],
      { filename: path.join(directory, filename) }
    );

  const unused = (key: string) =>
    expect.objectContaining({ messageId: 'unused', message: expect.stringContaining(`"${key}"`) });

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'no-unused-i18n-'));
    linter = new TSESLint.Linter({ cwd: directory });
    write('package.json', '{}');
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('uses literal references and validates the allowlist against the unsaved catalog', () => {
    write(catalog, `export const messages = { saved_key: 'Saved' } as const;`);
    write('src/usage.ts', `export const key = 'new_key';`);
    const buffer = `export const messages = { new_key: 'New', allowed_key: 'Allowed' } as const;`;

    expect(lint(catalog, buffer, ['allowed_key', 'saved_key'])).toEqual([
      expect.objectContaining({ messageId: 'invalidAllowListEntry', message: expect.stringContaining('"saved_key"') })
    ]);
  });

  it('excludes each catalog from its own references and scopes HTML to Query Builder', () => {
    const extensionSource = `export const messages = { shared_key: 'Extension', html_key: 'Extension' } as const;`;
    const queryBuilderSource = `export const messages = {
      'shared_key': 'Query Builder', html_key: 'Query Builder', query_key: 'Query Builder', outside_key: 'Outside'
    } as const;`;
    write(catalog, extensionSource);
    write(queryBuilderCatalog, queryBuilderSource);
    write('src/usage.ts', 'export const value = messages.query_key;');
    write('src/soql-builder-ui/modules/querybuilder/app/sample.html', '<template>{i18n.html_key}</template>');
    write('src/other.html', '<template>{i18n.outside_key}</template>');

    expect(lint(catalog, extensionSource)).toEqual([unused('html_key')]);
    expect(lint(queryBuilderCatalog, queryBuilderSource)).toEqual([unused('shared_key'), unused('outside_key')]);
  });

  it('parses an unchanged sibling once across two catalogs', () => {
    const source = `export const messages = { used_key: 'Used' } as const;`;
    const siblingSource = 'export const value = messages.used_key;';
    write(catalog, source);
    write(queryBuilderCatalog, source);
    write('src/usage.ts', siblingSource);
    const parse = vi.mocked(tsParser.parse);
    parse.mockClear();

    expect(lint(catalog, source)).toEqual([]);
    expect(lint(queryBuilderCatalog, source)).toEqual([]);
    expect(parse.mock.calls.filter(([text]) => text === siblingSource)).toHaveLength(1);
  });

  it('picks up sibling edits and deletions between lints', () => {
    const source = `export const messages = { first_key: 'First', other_key: 'Other' } as const;`;
    const sibling = 'src/usage.ts';
    write(sibling, 'export const value = messages.first_key;');

    expect(lint(catalog, source)).toEqual([unused('other_key')]);
    expect(lint(queryBuilderCatalog, source)).toEqual([unused('other_key')]);

    write(sibling, 'export const value = messages.other_key;');
    expect(lint(catalog, source)).toEqual([unused('first_key')]);

    fs.unlinkSync(path.join(directory, sibling));
    expect(lint(queryBuilderCatalog, source)).toEqual([unused('first_key'), unused('other_key')]);
  });
});
