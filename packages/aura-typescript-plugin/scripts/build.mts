/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import { build } from 'esbuild';

const outputs = [
  { format: 'cjs', outfile: 'dist/index.cjs', footer: { js: 'module.exports = module.exports.default;' } },
  { format: 'esm', outfile: 'dist/index.mjs' }
] as const;

await Effect.forEach(outputs, options =>
  Effect.tryPromise(() =>
    build({
      entryPoints: ['src/plugin.ts'],
      bundle: true,
      platform: 'neutral',
      target: 'es2022',
      sourcemap: true,
      ...options
    })
  )
).pipe(Effect.runPromise);
