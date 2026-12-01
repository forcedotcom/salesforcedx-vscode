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
    vi.mocked(createBrowserClient).mockReturnValue(Effect.dieMessage('selected browser'));
    vi.mocked(createNodeClient).mockReturnValue(Effect.dieMessage('selected node'));
    return runTest(
      createLanguageClient(URI.file('/extension'), 'SFDX').pipe(
        Effect.scoped,
        Effect.matchCause({
          onFailure: () => {
            expect(platform === 'web' ? createBrowserClient : createNodeClient).toHaveBeenCalledOnce();
            expect(platform === 'web' ? createNodeClient : createBrowserClient).not.toHaveBeenCalled();
          },
          onSuccess: () => expect.unreachable('the selected factory terminates the test')
        })
      )
    );
  });
});
