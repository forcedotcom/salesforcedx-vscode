/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RuleTester } from '@typescript-eslint/rule-tester';
import { ESLint } from 'eslint';
import { resolve } from 'node:path';
import { noSingleUseLocalConst } from '../src/noSingleUseLocalConst';

new RuleTester().run('no-single-use-local-const', noSingleUseLocalConst, {
  valid: [
    'function f() { const unused = getValue(); }',
    'function f() { const value = getValue(); use(value); return () => value; }',
    'function f() { let mutable = getValue(); return mutable; }',
    'const moduleConstant = getValue(); use(moduleConstant);',
    'export const exported = getValue(); use(exported);'
  ],
  invalid: [
    {
      code: `function* run() {
        const entities = Arr.dedupe(records.map(record => record.TracedEntityId).filter(isNotUndefined));
        const misses = yield* Effect.filter(entities, id => Cache.has(names, id).pipe(Effect.map(found => !found)));
      }`,
      output: null,
      errors: [{ messageId: 'singleUseLocalConst', data: { name: 'entities' }, line: 2, column: 15 }]
    },
    {
      code: 'function f() { const value = getValue(); doSomething(); return value; }',
      output: null,
      errors: [{ messageId: 'singleUseLocalConst', data: { name: 'value' } }]
    },
    {
      code: 'function* g() { const value = yield* effect; yield* otherEffect; return value; }',
      output: null,
      errors: [{ messageId: 'singleUseLocalConst', data: { name: 'value' } }]
    },
    {
      code: 'function f() { const { value, other } = getValues(); use(other, other); return () => value; }',
      output: null,
      errors: [{ messageId: 'singleUseLocalConst', data: { name: 'value' } }]
    },
    {
      code: 'function f() { const value = getValue(); { const value = 1; use(value, value); } return value; }',
      output: null,
      errors: [{ messageId: 'singleUseLocalConst', data: { name: 'value' } }]
    }
  ]
});

it('reports each case once with the repository ESLint config', async () => {
  const eslint = new ESLint({ cwd: resolve(__dirname, '../../..') });
  const [result] = await eslint.lintText(
    `export function* g() { const value = yield* [1]; return value; }
     export function f() { const value = Math.random(); return value; }`,
    { filePath: 'packages/eslint-local-rules/src/noSingleUseLocalConst.ts' }
  );
  const singleUseMessages = result.messages.filter(
    ({ ruleId }) => ruleId === 'local/inline-single-use-yield-binding' || ruleId === 'local/no-single-use-local-const'
  );
  expect(singleUseMessages.map(({ ruleId }) => ruleId)).toEqual([
    'local/inline-single-use-yield-binding',
    'local/no-single-use-local-const'
  ]);
}, 60_000);
