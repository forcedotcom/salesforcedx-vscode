/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import { setImmediate } from 'node:timers/promises';
import * as vscode from 'vscode';
import { runWebAuthEffect } from '../../../src/vscode/runWebAuth';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it('awaits development web configuration updates before bootstrap can continue', async () => {
  vi.stubEnv(
    'ESBUILD_WEB_CONFIG',
    '{"salesforce-web-console.instanceUrl":"https://example.test","salesforce-web-console.accessToken":"token"}'
  );
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const update = vi.fn(() => {
    started.resolve();
    return release.promise;
  });
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    update
  } as unknown as vscode.WorkspaceConfiguration);
  let finished = false;
  const applying = Effect.runPromise(runWebAuthEffect()).then(() => {
    finished = true;
  });
  await started.promise;
  await setImmediate();
  expect(finished).toBe(false);
  release.resolve();
  await applying;
  expect(update.mock.calls).toEqual([
    ['salesforce-web-console.instanceUrl', 'https://example.test', vscode.ConfigurationTarget.Workspace],
    ['salesforce-web-console.accessToken', 'token', vscode.ConfigurationTarget.Workspace]
  ]);
});
it('applies nested JSON configuration values to workspace settings unchanged', async () => {
  const sessionContext = {
    username: 'user@example.test',
    isSandbox: true,
    nested: {
      values: ['text', 42, false, null, { key: 'value' }]
    }
  };
  vi.stubEnv(
    'ESBUILD_WEB_CONFIG',
    JSON.stringify({
      'salesforce-web-console.sessionContext': sessionContext,
      'salesforce-web-console.protectedOrg': false
    })
  );
  const update = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    update
  } as unknown as vscode.WorkspaceConfiguration);

  await Effect.runPromise(runWebAuthEffect());

  expect(update.mock.calls).toEqual([
    ['salesforce-web-console.sessionContext', sessionContext, vscode.ConfigurationTarget.Workspace],
    ['salesforce-web-console.protectedOrg', false, vscode.ConfigurationTarget.Workspace]
  ]);
});
it.each([
  '{"salesforce-web-console.instanceUrl":"https://example.test",',
  '["not a configuration map"]',
  'null',
  '"not a configuration map"',
  '42',
  'true'
])('rejects invalid or non-object injected configuration %s without applying partial updates', async webConfig => {
  vi.stubEnv('ESBUILD_WEB_CONFIG', webConfig);
  const update = vi.fn();
  vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
    update
  } as unknown as vscode.WorkspaceConfiguration);
  expect(await Effect.runPromise(runWebAuthEffect().pipe(Effect.flip))).toMatchObject({ _tag: 'SchemaError' });
  expect(update).not.toHaveBeenCalled();
});
it.each([undefined, '', 'undefined'])('skips absent injected configuration %s', async webConfig => {
  vi.stubEnv('ESBUILD_WEB_CONFIG', webConfig);
  const getConfiguration = vi.spyOn(vscode.workspace, 'getConfiguration');

  await Effect.runPromise(runWebAuthEffect());

  expect(getConfiguration).not.toHaveBeenCalled();
});
