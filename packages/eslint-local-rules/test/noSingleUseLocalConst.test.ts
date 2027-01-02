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

const cwd = resolve(__dirname, '../../..');
const filePath = 'packages/eslint-local-rules/src/noSingleUseLocalConst.ts';
const filename = resolve(cwd, filePath);
const ruleName = 'local/no-single-use-local-const';

new RuleTester({
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: resolve(__dirname, '..') } }
}).run('no-single-use-local-const', noSingleUseLocalConst, {
  valid: [
    'function read() { const unused = 1; }',
    'function read() { const value = 1; console.log(value); return () => value; }',
    'function read() { const value = 1; return value + value; }',
    'function read() { let value = 1; return value; }',
    'const value = 1; console.log(value);',
    'export const value = 1; console.log(value);',
    'function read() { const value = { count: 1 }; type Count = typeof value.count; }',
    "function read() { const key = 'count'; interface Record { [key]: number } }",
    'function read() { const arrow: unknown = () => 1; return arrow; }',
    'function read() { const fn = function () { return 1; }; return fn; }',
    'function read(items: string[]) { const bound = items.slice.bind(items); return bound(1); }',
    'function read(source: { fn: () => number }) { const { fn } = source; return fn(); }',
    `import { Effect as Fx } from 'effect';
    function read() {
      const named = Fx.fn('read')(function* () { return yield* Fx.succeed(1); });
      const unnamed = Fx.fn(function* () { return yield* Fx.succeed(2); });
      return [named(), unnamed()];
    }`,
    'function read(items: number[]) { for (const item of items) console.log(item); }',
    'function read(items: number[]) { for (const key in items) console.log(key); }',
    'async function read(items: AsyncIterable<number>) { for await (const item of items) console.log(item); }',
    'function read(items: { id: number }[]) { for (const { id } of items) console.log(id); }'
  ].map(code => ({ filename, code })),
  invalid: [
    {
      name: 'entities regression from PR #8933',
      code: `import { Array as Arr, Cache, Effect } from 'effect';
      import { isNotUndefined } from 'effect/Predicate';
      function* run(records: { TracedEntityId?: string }[], names: Cache.Cache<string, string>) {
        const entities = Arr.dedupe(records.map(record => record.TracedEntityId).filter(isNotUndefined));
        const misses = yield* Effect.filter(entities, id => Cache.has(names, id).pipe(Effect.map(found => !found)));
      }`,
      binding: 'entities',
      line: 4
    },
    {
      code: 'function read() { const value = Date.now(); console.log("before"); return value; }',
      binding: 'value'
    },
    {
      code: 'function read() { const value = 1; return () => { { const value = 2; console.log(value, value); } return value; }; }',
      binding: 'value'
    },
    {
      code: 'function read() { const value = 1; type Value = typeof value; return typeof value; }',
      binding: 'value'
    },
    {
      code: 'function read(input: { value: number; fn: () => number }) { const { value, fn } = input; return fn() + value; }',
      binding: 'value'
    },
    {
      code: 'function read(items: number[]) { for (const item of items) { const doubled = item * 2; console.log(doubled); } }',
      binding: 'doubled'
    },
    {
      code: 'function read() { for (const start = 0; start < 1; ) break; }',
      binding: 'start'
    }
  ].map(({ code, binding, line = 1, name }) => ({
    filename,
    name,
    code,
    output: null,
    errors: [{ messageId: 'singleUseLocalConst', data: { name: binding }, line }]
  }))
});

it('registers the rule without enabling it in the repository config', async () => {
  const config = await new ESLint({ cwd }).calculateConfigForFile(filePath);
  expect(config?.plugins?.local.rules?.['no-single-use-local-const']).toBeDefined();
  expect(config?.rules?.[ruleName]).toBeUndefined();
});

it('reports yield bindings once when both rules are enabled', async () => {
  const yieldRuleName = 'local/inline-single-use-yield-binding';
  const eslint = new ESLint({ cwd, overrideConfig: { rules: { [ruleName]: 'error' } } });
  const [result] = await eslint.lintText(
    `import { Effect } from 'effect';
    export function* direct() { const direct = yield* Effect.succeed(1); return direct; }
    export function* call() { const argument = yield* Effect.succeed(1); return Effect.succeed(argument); }
    export function* delayed() { const delayed = yield* Effect.succeed(1); yield* Effect.void; return delayed; }
    export function* property() { const record = yield* Effect.succeed({ id: 1 }); return record.id; }
    export function* typed() { const value = yield* Effect.succeed(1); return value satisfies typeof value; }`,
    { filePath }
  );
  const messages = result.messages.filter(({ ruleId }) => ruleId === yieldRuleName || ruleId === ruleName);
  expect(messages.map(({ ruleId, line }) => ({ ruleId, line }))).toEqual([
    { ruleId: yieldRuleName, line: 2 },
    { ruleId: yieldRuleName, line: 3 },
    { ruleId: ruleName, line: 4 },
    { ruleId: ruleName, line: 5 },
    { ruleId: ruleName, line: 6 }
  ]);
}, 30_000);
