/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ESLint, type Rule } from 'eslint';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import plugin = require('..');
import { createJsonLinter } from './jsonLintHelper';

const RULE_NAME = 'package-json-wireit-no-redundant-lockfile';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wireit-lockfile-'));
const lintJson = createJsonLinter(RULE_NAME, plugin.rules![RULE_NAME] as Rule.RuleModule, directory);

beforeAll(() => {
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ packageManager: 'pnpm@12.14.0' }));
  fs.mkdirSync(path.join(directory, 'nested', 'packages', 'example'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'nested', 'package.json'), JSON.stringify({ name: '@example/workspace' }));
});

afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

describe(RULE_NAME, () => {
  it.each([
    'pnpm-lock.yaml',
    './pnpm-lock.yaml',
    '../pnpm-lock.yaml',
    '../../pnpm-lock.yaml',
    './../../../pnpm-lock.yaml',
    '/pnpm-lock.yaml',
    '/./pnpm-lock.yaml',
    '/../pnpm-lock.yaml',
    '/../../pnpm-lock.yaml',
    '/./../../../pnpm-lock.yaml',
    '//pnpm-lock.yaml',
    '//../pnpm-lock.yaml',
    '///pnpm-lock.yaml',
    '///../pnpm-lock.yaml'
  ])('reports %s through the exported plugin', input => {
    const code = JSON.stringify(
      { packageManager: 'pnpm@12.14.0', wireit: { build: { files: [input] } } },
      undefined,
      2
    );
    const messages = lintJson(code, 'package.json');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      ruleId: `local/${RULE_NAME}`,
      messageId: 'redundantLockfile',
      line: 6,
      column: 9
    });
    expect(messages[0].message).toContain(input);
  });

  it('inherits pnpm from an ancestor across intermediate manifests and arbitrary package layouts', () => {
    const code = JSON.stringify({ wireit: { build: { files: ['../../../pnpm-lock.yaml'] } } });
    expect(lintJson(code, 'nested/packages/example/package.json')).toHaveLength(1);
  });

  it.each(['npm@11.0.0', 'yarn@4.0.0', 'pnpm-other@1.0.0'])(
    'preserves explicit inputs when the current packageManager is %s',
    packageManager => {
      const code = JSON.stringify({ packageManager, wireit: { build: { files: ['pnpm-lock.yaml'] } } });
      expect(lintJson(code, 'nested/packages/example/package.json')).toEqual([]);
    }
  );

  it('uses the nearest ancestor packageManager, not a more distant pnpm declaration', () => {
    const nested = path.join(directory, 'npm-workspace');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, 'package.json'), JSON.stringify({ packageManager: 'npm@11.0.0' }));
    const code = JSON.stringify({ wireit: { build: { files: ['../pnpm-lock.yaml'] } } });
    expect(lintJson(code, 'npm-workspace/child/package.json')).toEqual([]);
  });

  it('does not assume pnpm without a packageManager declaration', () => {
    const code = JSON.stringify({ wireit: { build: { files: ['pnpm-lock.yaml'] } } });
    // The linted root replaces the on-disk pnpm manifest; detection must use the JSON AST.
    expect(lintJson(code, 'package.json')).toEqual([]);
  });

  it.each([
    { packageLocks: [] },
    { packageLocks: ['custom.lock'] },
    { packageLocks: ['package-lock.json', 'yarn.lock'] }
  ])('preserves inputs when packageLocks is $packageLocks', ({ packageLocks }) => {
    const code = JSON.stringify({
      packageManager: 'pnpm@12.14.0',
      wireit: {
        build: {
          files: ['pnpm-lock.yaml', '../../pnpm-lock.yaml', '/pnpm-lock.yaml', '/../pnpm-lock.yaml'],
          packageLocks
        }
      }
    });
    expect(lintJson(code, 'package.json')).toEqual([]);
  });

  it.each(['pnpm@12.14.0', 'npm@11.0.0'])(
    'reports explicitly tracked pnpm locks with packageManager %s',
    packageManager => {
      const code = JSON.stringify({
        packageManager,
        wireit: {
          build: { files: ['../../pnpm-lock.yaml'], packageLocks: ['custom.lock', 'pnpm-lock.yaml'] }
        }
      });
      expect(lintJson(code, 'package.json')).toHaveLength(1);
    }
  );

  it('checks every Wireit task, including tasks absent from scripts, and applies overrides per task', () => {
    const code = JSON.stringify({
      packageManager: 'pnpm@12.14.0',
      scripts: { compile: 'wireit' },
      wireit: {
        compile: { files: ['pnpm-lock.yaml', '../pnpm-lock.yaml'] },
        'internal:task': { files: ['../../pnpm-lock.yaml'] },
        disabled: { files: ['pnpm-lock.yaml'], packageLocks: [] },
        custom: { files: ['pnpm-lock.yaml'], packageLocks: ['custom.lock'] }
      }
    });
    expect(lintJson(code, 'package.json').map(message => message.messageId)).toEqual([
      'redundantLockfile',
      'redundantLockfile',
      'redundantLockfile'
    ]);
  });

  it('preserves installed lockfiles, exclusions, globs, descendant lockfiles, and other inputs', () => {
    const code = JSON.stringify({
      packageManager: 'pnpm@12.14.0',
      wireit: {
        build: {
          files: [
            'node_modules/.pnpm/lock.yaml',
            '../../node_modules/.pnpm/lock.yaml',
            '!pnpm-lock.yaml',
            '!../../pnpm-lock.yaml',
            '!/pnpm-lock.yaml',
            '!/../pnpm-lock.yaml',
            '**/pnpm-lock.yaml',
            '/**/pnpm-lock.yaml',
            '../*/pnpm-lock.yaml',
            'fixtures/pnpm-lock.yaml',
            '/fixtures/pnpm-lock.yaml',
            '../sibling/pnpm-lock.yaml',
            '/../sibling/pnpm-lock.yaml',
            'pnpm-lock.yaml.backup',
            'package-lock.json',
            'yarn.lock',
            'src/**/*.ts'
          ],
          output: ['pnpm-lock.yaml']
        }
      }
    });
    expect(lintJson(code, 'package.json')).toEqual([]);
  });

  it.each([{}, { wireit: {} }, { wireit: { build: { command: 'tsc' } } }, { wireit: { build: { files: [] } } }])(
    'ignores manifests without lockfile inputs: %j',
    manifest => {
      expect(lintJson(JSON.stringify({ packageManager: 'pnpm@12.14.0', ...manifest }), 'package.json')).toEqual([]);
    }
  );

  it('ignores files other than package.json', () => {
    const code = JSON.stringify({ packageManager: 'pnpm@12.14.0', wireit: { build: { files: ['pnpm-lock.yaml'] } } });
    expect(lintJson(code, 'other.json')).toEqual([]);
  });

  it.each(['package.json', 'packages/eslint-local-rules/package.json'])(
    'is enabled for repository manifest %s',
    async filename => {
      const eslint = new ESLint({ cwd: path.resolve(__dirname, '../../..') });
      const config = await eslint.calculateConfigForFile(filename);
      expect(config?.rules?.[`local/${RULE_NAME}`]).toEqual([2]);
    }
  );
});
