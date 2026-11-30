/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RuleTester } from '@typescript-eslint/rule-tester';
import { preferEffectStringTrim } from '../src/preferEffectStringTrim';

const effectImport = "import * as Effect from 'effect/Effect';";
const ruleTester = new RuleTester();

ruleTester.run('prefer-effect-string-trim', preferEffectStringTrim, {
  valid: [
    ...[
      'Effect.map(String.trim)',
      'Effect.map(value => value?.trim())',
      'Effect.map(value => value.trim?.())',
      'Effect.map(value => value?.trim?.())',
      'Effect.map(value => value?.trim() ?? "")',
      'Effect.map(value => (value ?? "").trim())',
      'Effect.map(value => value.trim() ?? "")',
      'Effect.map(value => value == null ? value : value.trim())',
      'Effect.map(value => value && value.trim())',
      'Effect.map(value => value.trim().toLowerCase())',
      'Effect.map(value => parse(value.trim()))',
      'Effect.map(({ stdout }) => stdout.trim())',
      'Effect.map(value => value.name.trim())',
      'Effect.map(value => other.trim())',
      'Effect.map(value => { log(value); return value.trim(); })',
      'Effect.map(value => { return value.trim(); log(value); })',
      'Effect.map(async value => value.trim())',
      'Effect.map(function* (value) { return value.trim(); })',
      'Effect.map((value = fallback) => value.trim())',
      'Effect.map((value, other) => value.trim())',
      'Effect.map(value => value.trim(argument))',
      'Effect.map(...callbacks)',
      'Effect.map()',
      'Effect.map(a, b, value => value.trim())',
      'Effect.mapError(value => value.trim())',
      'Effect.map?.(value => value.trim())',
      'values.map(value => value.trim())',
      'value.trim()',
      'function run(Effect) { return Effect.map(value => value.trim()); }'
    ].map(code => `${effectImport}\n${code}`),
    'Effect.map(value => value.trim())',
    "import * as Effect from 'other'; Effect.map(value => value.trim());",
    "import { Effect } from 'other'; Effect.map(value => value.trim());",
    "import type * as Effect from 'effect/Effect'; Effect.map(value => value.trim());",
    "import type { Effect } from 'effect'; Effect.map(value => value.trim());"
  ],
  invalid: [
    ...[
      'Effect.map(value => value.trim())',
      'effect.pipe(Effect.map(name => name.trim()))',
      'Effect.map(effect, value => value.trim())',
      'Effect.map((value: string) => value.trim())',
      'Effect.map(value => { return value.trim(); })',
      'Effect.map(function (value) { return value.trim(); })',
      'Effect.map(value => value /* preserve comment */ .trim())'
    ].map(code => ({
      code: `${effectImport}\n${code}`,
      errors: [{ messageId: 'useStringTrim' as const }],
      output: null
    })),
    ...[
      "import * as Fx from 'effect/Effect'; Fx.map(value => value.trim());",
      "import { Effect } from 'effect'; Effect.map(value => value.trim());",
      "import { Effect as Fx } from 'effect'; Fx.map(value => value.trim());"
    ].map(code => ({
      code,
      errors: [{ messageId: 'useStringTrim' as const }],
      output: null
    }))
  ]
});
