/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { runTest } from '../runTest';
import * as Effect from 'effect/Effect';
import * as Cause from 'effect/Cause';
import { createBrowserClient } from '../../src/languageClientBrowser';

const client = vi.hoisted(() => ({ start: vi.fn(), dispose: vi.fn(), construct: vi.fn() }));
vi.mock('vscode-languageclient/browser', () => ({
  LanguageClient: class {
    constructor() {
      client.construct();
    }
    public start = client.start;
    public dispose = client.dispose;
  }
}));

describe('Aura browser client resource ownership', () => {
  const terminate = vi.fn();
  beforeEach(() => {
    vi.stubGlobal(
      'Worker',
      class {
        public terminate = terminate;
      }
    );
    client.dispose.mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('terminates the worker when language client construction fails', () =>
    runTest(
      Effect.gen(function* () {
        const failure = new Error('construction failed');
        client.construct.mockImplementation(() => {
          throw failure;
        });
        const result = yield* createBrowserClient('https://host/auraServer.js', {}).pipe(
          Effect.scoped,
          Effect.catchAll(error => Effect.succeed(error.cause))
        );
        expect(result).toBe(failure);
        expect(terminate).toHaveBeenCalledOnce();
      })
    ));

  it('disposes the client and worker when initialization rejects', () =>
    runTest(
      Effect.gen(function* () {
        const failure = new Error('initialize failed');
        client.start.mockRejectedValue(failure);
        const result = yield* createBrowserClient('https://host/auraServer.js', {}).pipe(
          Effect.flatMap(languageClient => Effect.tryPromise(() => languageClient.start())),
          Effect.scoped,
          Effect.catchAll(error => Effect.succeed(error.cause))
        );
        expect(result).toBe(failure);
        expect(client.dispose).toHaveBeenCalledOnce();
        expect(terminate).toHaveBeenCalledOnce();
      })
    ));

  it('terminates the worker even if client disposal rejects', () =>
    runTest(
      Effect.gen(function* () {
        client.dispose.mockRejectedValue(new Error('dispose failed'));
        yield* createBrowserClient('https://host/auraServer.js', {}).pipe(
          Effect.scoped,
          Effect.matchCause({
            onFailure: cause => expect(Cause.pretty(cause)).toContain('dispose failed'),
            onSuccess: () => expect.unreachable('client disposal must reject')
          })
        );
        expect(terminate).toHaveBeenCalledOnce();
      })
    ));
});
