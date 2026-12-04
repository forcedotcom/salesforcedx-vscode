/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { URI } from 'vscode-uri';
import { createBrowserClient } from '../../src/languageClientBrowser';
import { createNodeClient } from '../../src/languageClientNode';
import { createLanguageClient } from '../../src/languageClient';
import { runTest } from '../runTest';

vi.mock('../../src/languageClientBrowser', () => ({ createBrowserClient: vi.fn() }));
vi.mock('../../src/languageClientNode', () => ({ createNodeClient: vi.fn() }));

describe('Aura language client platform selection', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, 'node', 'web'])('selects the %s build platform without an ambient flag', platform => {
    vi.stubEnv('ESBUILD_PLATFORM', platform);
    vi.mocked(createBrowserClient).mockReturnValue(Effect.die(new Error('selected browser')));
    vi.mocked(createNodeClient).mockReturnValue(Effect.die(new Error('selected node')));
    return runTest(
      createLanguageClient(URI.file('/extension'), 'SFDX', {
        auraNamespaceRoots: [{ uri: 'memfs://org/project%20one/aura', namespace: 'c' }]
      }).pipe(
        Effect.scoped,
        Effect.matchCause({
          onFailure: () => {
            expect(platform === 'web' ? createBrowserClient : createNodeClient).toHaveBeenCalledOnce();
            expect(platform === 'web' ? createNodeClient : createBrowserClient).not.toHaveBeenCalled();
            const options =
              platform === 'web'
                ? vi.mocked(createBrowserClient).mock.calls[0][1]
                : vi.mocked(createNodeClient).mock.calls[0][1];
            expect(options.initializationOptions).toEqual({
              workspaceType: 'SFDX',
              auraNamespaceRoots: [{ uri: 'memfs://org/project%20one/aura', namespace: 'c' }]
            });
            expect(options.synchronize?.configurationSection).toEqual(['html', 'css']);
            expect(options.documentSelector).toEqual(
              expect.arrayContaining(
                ['aura', 'html'].map(language => ({
                  language,
                  scheme: 'file',
                  pattern: '**/*.{cmp,app,intf,evt,design,auradoc,tokens}'
                }))
              )
            );
          },
          onSuccess: () => expect.unreachable('the selected factory terminates the test')
        })
      )
    );
  });
});
