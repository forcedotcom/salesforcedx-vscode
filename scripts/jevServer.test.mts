/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner';
import { afterEach, expect, it, vi } from 'vitest';
import { withJevServer } from './shared/jevServer.mts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// This exercises an isolated subprocess used by Ubuntu-only workflows.
it.skipIf(process.platform === 'win32')(
  'isolates the server while preserving workflow credentials and config for the script',
  async () => {
    vi.stubEnv('OPENCODE_API_KEY', 'test-provider-key');
    vi.stubEnv('IDEE_GH_TOKEN', 'test-approval-token');
    vi.stubEnv('GITHUB_TOKEN', 'test-github-token');
    vi.stubEnv('GITHUB_REPOSITORY', 'forcedotcom/salesforcedx-vscode');
    vi.stubEnv('OPENCODE_PASSWORD', 'stale-password');
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const directory = yield* fs.makeTempDirectoryScoped();
      const script = `${directory}/check.mjs`;
      yield* fs.writeFileString(
        script,
        `
      import assert from 'node:assert/strict';
      assert.equal(process.env.IDEE_GH_TOKEN, 'test-approval-token');
      assert.equal(process.env.GITHUB_TOKEN, 'test-github-token');
      assert.equal(process.env.GITHUB_REPOSITORY, 'forcedotcom/salesforcedx-vscode');
      assert.equal(process.env.HOME, ${JSON.stringify(process.env.HOME)});
      assert.equal(process.env.OPENCODE_PASSWORD, process.env.EXPECTED_PASSWORD);
        `
      );
      yield* withJevServer(script).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(command => {
            if (command._tag === 'StandardCommand' && command.command === 'opencode') {
              expect(command.options.env?.IDEE_GH_TOKEN).toBe('');
              expect(command.options.env?.GITHUB_TOKEN).toBe('');
              expect(command.options.env?.GITHUB_REPOSITORY).toBe('');
              expect(command.options.env?.HOME).not.toBe(process.env.HOME);
              expect(command.options.env?.OPENCODE_API_KEY).toBe('test-provider-key');
              const password = command.options.env?.OPENCODE_PASSWORD;
              expect(password).toMatch(/^[a-f0-9]{64}$/);
              vi.stubEnv('EXPECTED_PASSWORD', String(password));
              return spawner.spawn(
                ChildProcess.make(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], command.options)
              );
            }
            return spawner.spawn(command);
          })
        )
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

    const serverPassword = process.env.EXPECTED_PASSWORD;
    const encoded = Buffer.from(`opencode:${serverPassword}`).toString('base64');
    expect(log.mock.calls).toEqual([[`::add-mask::${serverPassword}`], [`::add-mask::${encoded}`]]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:4096/api/info');
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('authorization')).toBe(`Basic ${encoded}`);
  }
);
