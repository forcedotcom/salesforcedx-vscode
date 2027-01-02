/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RuleTester } from '@typescript-eslint/rule-tester';
import { inlineSingleUseYieldBinding } from '../src/inlineSingleUseYieldBinding';

const ruleTester = new RuleTester();
const withEffectImport = (code: string): string => `import { Effect } from 'effect';\n${code}`;

ruleTester.run('inline-single-use-yield-binding', inlineSingleUseYieldBinding, {
  valid: [
    'function* g() { const x = yield* e; return x + x; }',
    'function* g() { const x = yield* e; yield* f(x); return x; }',
    'function* g() { let x = yield* e; return x; }',
    'function* g() { const { x } = yield* e; return x; }',
    'function* g() { const x = e; return x; }',
    'function* g() { const x = yield e; return x; }',
    'function* g() { const x = yield* e; yield* sideEffect; return x; }',
    'function* g() { const x = yield* e; return () => x; }',
    'function* g() { const x = yield* e; return f(sideEffect(), x); }',
    'function* g() { const x = yield* e; return { x }; }',
    'function* g() { const x = yield* e; return x.field; }',
    'function* g() { const x = yield* e; return other.x; }',
    'function* g() { const x = yield* e; { const x = 1; return x; } return x + x; }',
    'function* g() { const x = yield* e, y = 1; return x; }',
    'function* g() { const x = yield* e; return f(...x); }',
    'function* g() { const x = yield* e; return x = 1; }',
    'function* g() { const x = yield* e; return Effect.succeed(x); }',
    "import { Effect } from './other'; function* g() { const x = yield* e; return Effect.succeed(x); }",
    "import * as Effect from 'effect/Option'; function* g() { const x = yield* e; return Effect.some(x); }",
    "import type { Effect } from 'effect'; function* g() { const x = yield* e; return Effect.succeed(x); }",
    "import { type Effect } from 'effect'; function* g() { const x = yield* e; return Effect.succeed(x); }",
    withEffectImport('function* g(Effect) { const x = yield* e; return Effect.succeed(x); }'),
    withEffectImport('function* g(method) { const x = yield* e; return Effect[method](x); }'),
    withEffectImport('function* g() { const x = yield* e; yield* Effect.succeed(x); return x; }'),
    withEffectImport('function* g() { const x = yield* e; yield* sideEffect; return Effect.succeed(x); }'),
    withEffectImport('function* g() { const x = yield* e; return Effect.map(e, x); }'),
    withEffectImport('function* g() { const x = yield* e; return Effect.all(...x); }'),
    withEffectImport('function* g() { const x = yield* e; const y = yield* Effect.forEach(x, f); return y.length; }'),
    withEffectImport('function* g() { const x = yield* e; const y = Effect.succeed(x), z = 1; return y; }'),
    withEffectImport('function* g() { const x = yield* e; yield Effect.succeed(x); }')
  ],
  invalid: [
    {
      code: 'function* g() { const x = yield* e; return x; }',
      output: 'function* g() { return yield* e; }',
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; yield* f(x); }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; const y = yield* f(x); return y + y; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; const y = f(x); return y + y; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; return f(x); }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; return f(x, y); }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'let f = oldF; function* g() { const x = yield* e; return f(x); }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'let f = oldF; function* g() { const x = yield* e; yield* f(x); }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g(kind) { switch (kind) { case 1: const x = yield* e; return x; } }',
      output: 'function* g(kind) { switch (kind) { case 1: return yield* e; } }',
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g(kind) { switch (kind) { case 1: const x = yield* e; return f(x); } }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e; // preserve\n return x; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const /* keep */ x = yield* e; return x; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = /* explanation */ yield* e; return x; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* e /* why this delegates */; return x; }',
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: 'function* g() { const x = yield* /* kept in initializer */ e; return x; }',
      output: 'function* g() { return yield* /* kept in initializer */ e; }',
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: `import * as Effect from 'effect/Effect';
      function* loadTagsFromIndex(content: string) {
        const index: TagAttrs[] = yield* Effect.try(() => JSON.parse(content));
        yield* Effect.forEach(
          index,
          data => createTag(data).pipe(Effect.tap(tag => Effect.sync(() => tags.set(getTagName(tag), tag)))),
          { discard: true }
        );
      }`,
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding', line: 3 }]
    },
    {
      code: "import { Effect as Fx } from 'effect'; function* g() { const x = yield* e; const y = Fx.succeed(x); }",
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: "import * as Fx from 'effect/Effect'; function* g() { const x = yield* e; const y = yield* Fx.all(x); }",
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: withEffectImport("function* g() { const x = yield* e; return Effect['succeed'](x); }"),
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: withEffectImport('function* g() { const x = yield* e; return yield* Effect.forEach(x, f); }'),
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    },
    {
      code: withEffectImport('function* g() { const x = yield* e; Effect.runFork(x); }'),
      output: null,
      errors: [{ messageId: 'inlineSingleUseYieldBinding' }]
    }
  ]
});
