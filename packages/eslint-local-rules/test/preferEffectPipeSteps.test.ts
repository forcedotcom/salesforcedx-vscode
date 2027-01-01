/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RuleTester } from '@typescript-eslint/rule-tester';
import { preferEffectPipeSteps } from '../src/preferEffectPipeSteps';

const withEffectImport = (code: string): string => `import * as Effect from 'effect/Effect';\n${code}`;

new RuleTester().run('prefer-effect-pipe-steps', preferEffectPipeSteps, {
  valid: [
    ...[
      'source.pipe(Effect.map(Xml.parse), Effect.flatMap(Effect.fromResult))',
      'source.pipe(Effect.map(makeGitHub), Effect.map(GitHub.of))',
      'Ref.get(classItems).pipe(Effect.map(readTestItems), Effect.map(use))',
      'source.pipe(Effect.map(auth => auth.getFields()), Effect.map(orgIdFrom), Effect.map(Option.getOrUndefined))',
      'source.pipe(Effect.flatMap(arr => S.decodeUnknownEffect(S.Array(FilePropertiesSchema))(arr)))',
      'source.pipe(Effect.flatMap(context => program.pipe(Effect.provide(context))))',
      'source.pipe(Effect.map(x => f(g(x), x)))',
      'source.pipe(Effect.map(x => x.f(g(x))))',
      'source.pipe(Effect.map(x => f(x?.getFields())))',
      'source.pipe(Effect.map(async x => f(g(x))))',
      'source.pipe(Effect.map(x => f(g(other))))',
      'pipe(Effect.map(x => f(g(x))))',
      'source.pipe(Effect.map(x => x.getFields()))',
      'function run(Effect) { return source.pipe(Effect.map(x => f(g(x)))); }'
    ].map(withEffectImport),
    "import * as Effect from 'other'; source.pipe(Effect.map(x => f(g(x))));"
  ],
  invalid: [
    ...[
      'source.pipe(Effect.flatMap(content => Effect.fromResult(Xml.parse(content))))',
      'source.pipe(Effect.map(token => GitHub.of(makeGitHub(token))))',
      'Ref.get(classItems).pipe(Effect.map(items => use(readTestItems(items))))',
      'source.pipe(Effect.map(auth => Option.getOrUndefined(orgIdFrom(auth.getFields()))))',
      'pipe(source, Effect.map(x => f(g(x))))'
    ].map(code => ({ code: withEffectImport(code), errors: [{ messageId: 'splitCalls' as const }], output: null })),
    {
      code: "import { Effect as Fx } from 'effect'; source.pipe(Fx.flatMap(x => f(g(x))));",
      errors: [{ messageId: 'splitCalls' }],
      output: null
    }
  ]
});
