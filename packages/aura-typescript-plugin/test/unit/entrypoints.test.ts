/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Schema from 'effect/Schema';
import * as Effect from 'effect/Effect';
import ts from 'typescript/lib/tsserverlibrary.js';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { completion, controllerFile, controllerText, makeSession } from '../sessionHarness.js';

const Factory = Schema.declare<ts.server.PluginModuleFactory>(
  (value): value is ts.server.PluginModuleFactory => typeof value === 'function'
);

describe('physical package entrypoints', () => {
  it('exports a directly require-able desktop plugin initializer', () => {
    const exported: unknown = createRequire(import.meta.url)(
      fileURLToPath(new URL('../../dist/index.cjs', import.meta.url))
    );
    const session = makeSession({ factory: Schema.decodeUnknownSync(Factory)(exported) });
    expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    session.close();
  });

  it('exports the browser ESM default initializer', () =>
    Effect.gen(function* () {
      const exported: unknown = yield* Effect.tryPromise(
        () => import(new URL('../../dist/index.mjs', import.meta.url).href)
      );
      const factory = (yield* Schema.decodeUnknownEffect(Schema.Struct({ default: Factory }))(exported)).default;
      const session = makeSession({ factory });
      expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
        expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
      );
      session.close();
    }).pipe(Effect.runPromise));

  it('runs a self-contained bundle without Node globals or native Symbol.dispose', () => {
    const path = fileURLToPath(new URL('../../dist/index.cjs', import.meta.url));
    const text = ts.sys.readFile(path);
    assert(text);
    const symbols = new Proxy(Symbol.bind(undefined), {
      get: (_target, key) => (key === 'dispose' ? undefined : Reflect.get(Symbol, key))
    });
    const exported: unknown = runInNewContext(text, {
      module: { exports: {} },
      Symbol: symbols,
      TextEncoder,
      TextDecoder,
      URL,
      URLSearchParams,
      performance,
      setTimeout,
      clearTimeout,
      queueMicrotask
    });
    const session = makeSession({ factory: Schema.decodeUnknownSync(Factory)(exported) });
    expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    expect(() => session.service.getSemanticDiagnostics(controllerFile)).not.toThrow();
    session.close();
  });
});
