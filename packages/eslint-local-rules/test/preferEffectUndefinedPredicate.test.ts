/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as parser from '@typescript-eslint/parser';
import { RuleTester } from '@typescript-eslint/rule-tester';
import { TSESLint } from '@typescript-eslint/utils';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { preferEffectUndefinedPredicate } from '../src/preferEffectUndefinedPredicate';

new RuleTester().run('prefer-effect-undefined-predicate', preferEffectUndefinedPredicate, {
  valid: [
    'x == undefined; undefined != x; x == null; null != x; x === null; null !== x;',
    "typeof x === 'undefined'; x !== void 0; x === globalThis.undefined; obj.undefined !== x; obj[undefined] === x;",
    'function compare(undefined: string) { return x === undefined || undefined !== x; }',
    'function compare() { return () => x === undefined; const undefined = 0; }',
    "import { value as undefined } from './value'; x !== undefined;"
  ],
  invalid: [
    {
      code: 'value === undefined;',
      output: "import { isUndefined } from 'effect/Predicate';\n\nisUndefined(value);",
      errors: [{ messageId: 'preferPredicate', data: { predicate: 'isUndefined' } }]
    },
    {
      code: "import { isUndefined as missing } from 'effect/Predicate'; undefined === obj.value;",
      output: "import { isUndefined as missing } from 'effect/Predicate'; missing(obj.value);",
      errors: [{ messageId: 'preferPredicate', data: { predicate: 'isUndefined' } }]
    },
    {
      code: "import { isNotUndefined, isString } from 'effect/Predicate'; if (lwcHover !== undefined) returnHover(lwcHover);",
      output:
        "import { isNotUndefined, isString } from 'effect/Predicate'; if (isNotUndefined(lwcHover)) returnHover(lwcHover);",
      errors: [{ messageId: 'preferPredicate', data: { predicate: 'isNotUndefined' } }]
    },
    {
      code: "import * as Predicate from 'effect/Predicate'; undefined !== value;",
      output: "import * as Predicate from 'effect/Predicate'; Predicate.isNotUndefined(value);",
      errors: [{ messageId: 'preferPredicate', data: { predicate: 'isNotUndefined' } }]
    },
    {
      code: "import { isString } from 'effect/Predicate'; value !== undefined;",
      output: "import { isNotUndefined, isString } from 'effect/Predicate'; isNotUndefined(value);",
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: "'use client';\nfunction check() { return(first(), last()) === undefined; }",
      output:
        "'use client';\nimport { isUndefined } from 'effect/Predicate';\n\nfunction check() { return isUndefined((first(), last())); }",
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: 'const isUndefined = other; value === undefined;',
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: "import { isNotUndefined } from 'effect/Predicate'; function check(isNotUndefined: unknown) { return value !== undefined; }",
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: "import type { isNotUndefined } from 'effect/Predicate'; value !== undefined;",
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: 'function check() { return isUndefined; } value === undefined;',
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: '// @ts-expect-error\nvalue !== undefined;',
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: 'value /* keep this comment */ === undefined;',
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    },
    {
      code: 'value !== undefined;',
      languageOptions: { parserOptions: { sourceType: 'script' } },
      output: null,
      errors: [{ messageId: 'preferPredicate' }]
    }
  ]
});

it('autofixes both comparisons without changing hover fallback or narrowing', () => {
  const source = `
    const auraHover = (_missing: undefined) => 'Aura hover';
    const hoverWithInequality = (lwcHover: string | null | undefined): string | null => {
      if (lwcHover !== undefined) return lwcHover;
      return auraHover(lwcHover);
    };
    const hoverWithEquality = (lwcHover: string | null | undefined): string | null => {
      if (lwcHover === undefined) return auraHover(lwcHover);
      return lwcHover;
    };
    [hoverWithInequality, hoverWithEquality].map(hover => [hover(null), hover(undefined), hover('LWC hover')]);
  `;
  const filename = `${__dirname}/undefinedPredicateHover.ts`;
  const { messages, output } = new TSESLint.Linter().verifyAndFix(
    source,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser },
        plugins: { local: { rules: { 'prefer-effect-undefined-predicate': preferEffectUndefinedPredicate } } },
        rules: { 'local/prefer-effect-undefined-predicate': 'error' }
      }
    ],
    { filename }
  );
  expect(messages).toEqual([]);
  expect(output).toContain('if (isNotUndefined(lwcHover))');
  expect(output).toContain('if (isUndefined(lwcHover))');

  const compilerOptions: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    noEmitOnError: true,
    skipLibCheck: true,
    strict: true,
    types: []
  };
  const host = ts.createCompilerHost(compilerOptions);
  host.readFile = path => (ts.sys.resolvePath(path) === ts.sys.resolvePath(filename) ? output : ts.sys.readFile(path));
  let javascript: string | undefined;
  const { diagnostics } = ts.createProgram([filename], compilerOptions, host).emit(undefined, (_path, text) => {
    javascript = text;
  });
  expect(diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
  assert(javascript);

  const hovers: unknown = runInNewContext(javascript, { require, exports: {} });
  expect(hovers).toEqual([
    [null, 'Aura hover', 'LWC hover'],
    [null, 'Aura hover', 'LWC hover']
  ]);
});
