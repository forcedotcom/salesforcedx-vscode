/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as htmlParser from '@html-eslint/parser';
import * as tsParser from '@typescript-eslint/parser';
import { ESLint } from 'eslint';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const localPlugin: ESLint.Plugin = require('../out/index.js');

const queryBuilderDir = 'src/soql-builder-ui/modules/querybuilder';
const htmlPath = `${queryBuilderDir}/app/sample.html`;
const catalogPath = `${queryBuilderDir}/messages/i18n.ts`;

const createEslintForFixture = (cwd: string): ESLint =>
  new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [
      { plugins: { local: localPlugin } },
      {
        files: ['**/*.html'],
        languageOptions: { parser: htmlParser },
        rules: { 'local/query-builder-html-i18n-keys': 'error' }
      },
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tsParser },
        rules: { 'local/no-unused-i18n-messages': 'error' }
      }
    ]
  });

const writeQueryBuilderFixture = (cwd: string, html: string, catalog: string): void => {
  fs.writeFileSync(path.join(cwd, 'package.json'), '{}');
  for (const [file, source] of [
    [htmlPath, html],
    [catalogPath, catalog]
  ]) {
    const absolutePath = path.join(cwd, file);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, source);
  }
};

describe('query-builder-html-i18n-keys', () => {
  it('passes when i18n keys exist in catalog', async () => {
    const eslint = createEslintForFixture(path.join(__dirname, 'fixtures', 'query-builder-html-i18n'));
    const [result] = await eslint.lintFiles([htmlPath]);
    expect(result.messages).toEqual([]);
  });

  it('reports each repeated unknown key at its own range and rereads the catalog on the next lint run', async () => {
    using fixture = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'query-builder-i18n-'));
    writeQueryBuilderFixture(
      fixture.path,
      '<template>\n  <p title={i18n.repeat_key}>{i18n.repeat_key}</p>\n  <p>{i18n.before_key}</p>\n</template>',
      "export const messages = { before_key: 'Before' } as const;"
    );
    const eslint = createEslintForFixture(fixture.path);

    const [htmlBefore, catalogBefore] = await eslint.lintFiles([htmlPath, catalogPath]);
    const repeatKeyDiagnostic = {
      messageId: 'unknownKey',
      message: 'i18n key "repeat_key" is not defined in querybuilder/messages/i18n.ts'
    };
    expect(htmlBefore.messages).toMatchObject([
      { ...repeatKeyDiagnostic, line: 2, column: 13, endLine: 2, endColumn: 28 },
      { ...repeatKeyDiagnostic, line: 2, column: 31, endLine: 2, endColumn: 46 }
    ]);
    expect(catalogBefore.messages).toEqual([]);

    fs.writeFileSync(path.join(fixture.path, catalogPath), "export const messages = { repeat_key: 'After' } as const;");

    const [htmlAfter, catalogAfter] = await eslint.lintFiles([htmlPath, catalogPath]);
    expect(htmlAfter.messages).toMatchObject([
      { messageId: 'unknownKey', message: 'i18n key "before_key" is not defined in querybuilder/messages/i18n.ts' }
    ]);
    expect(catalogAfter.messages).toEqual([]);
  });

  it('stops both rules at the first existing manifest even if it is malformed', async () => {
    using fixture = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'query-builder-i18n-'));
    writeQueryBuilderFixture(
      fixture.path,
      '<template><p>{i18n.used_key} {i18n.missing_key}</p></template>',
      "export const messages = { used_key: 'Used' } as const;"
    );
    const eslint = createEslintForFixture(fixture.path);

    const [htmlBefore, catalogBefore] = await eslint.lintFiles([htmlPath, catalogPath]);
    expect(htmlBefore.messages).toMatchObject([{ messageId: 'unknownKey' }]);
    expect(catalogBefore.messages).toEqual([]);

    fs.writeFileSync(path.join(fixture.path, 'src/soql-builder-ui/package.json'), '{');

    const [htmlAfter, catalogAfter] = await eslint.lintFiles([htmlPath, catalogPath]);
    expect(htmlAfter.messages).toEqual([]);
    expect(catalogAfter.messages).toMatchObject([
      {
        messageId: 'unused',
        message: 'Message key "used_key" is not used. Remove it or add to allowList if used via constants.'
      }
    ]);
  });
});
