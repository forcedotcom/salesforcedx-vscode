/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { nls } from '../../../src/messages';
import { LineBreakpointMetadataService } from '../../../src/services/lineBreakpointMetadataService';

const setPlatform = (platform: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: platform });

describe('LineBreakpointMetadataService', () => {
  const originalPlatform = process.platform;
  const getLineBreakpointInfo = vi.fn();
  const callOrder: string[] = [];

  beforeEach(() => {
    callOrder.length = 0;
    // The VS Code mock types this callback as void, though the production API is awaitable.
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    (vscode.workspace.openTextDocument as ReturnType<typeof vi.fn>).mockImplementation(() =>
      Promise.resolve().then(() => callOrder.push('openTextDocument'))
    );
    (vscode.extensions.getExtension as ReturnType<typeof vi.fn>).mockReturnValue({
      activate: vi.fn().mockImplementation(() => {
        callOrder.push('activateLanguageServer');
        return Promise.resolve({ client: { getLineBreakpointInfo } });
      })
    });
  });

  afterEach(() => setPlatform(originalPlatform));

  it('requests Windows metadata with the LS document URI and returns adapter-spelled URIs', async () => {
    setPlatform('win32');
    const uri = URI.file('c:\\workspace\\force-app\\main\\default\\classes\\Example.cls');
    getLineBreakpointInfo.mockResolvedValue([{ uri: uri.toString(), typeref: 'Example', lines: [3] }]);
    const runtime = ManagedRuntime.make(LineBreakpointMetadataService.layer);
    try {
      const result = await runtime.runPromise(
        Effect.flatMap(LineBreakpointMetadataService, service => service.ensure([uri]))
      );

      expect(uri.toString()).toContain('c%3A');
      expect(getLineBreakpointInfo).toHaveBeenCalledWith(uri.toString());
      expect(result).toEqual([{ uri: uri.toString().replace('%3A', ':'), typeref: 'Example', lines: [3] }]);
      expect(callOrder).toEqual(['activateLanguageServer', 'openTextDocument']);
    } finally {
      await runtime.dispose();
    }
  });

  it('explains when the language server has not loaded a breakpoint file', async () => {
    getLineBreakpointInfo.mockRejectedValue(new Error('No document state is available'));
    const uri = URI.file('/workspace/force-app/main/default/classes/AccountService.cls');
    const runtime = ManagedRuntime.make(LineBreakpointMetadataService.layer);
    try {
      await expect(
        runtime.runPromise(Effect.flatMap(LineBreakpointMetadataService, service => service.ensure([uri])))
      ).rejects.toMatchObject({
        message: nls.localize('apex_language_server_breakpoint_metadata_unavailable', 'AccountService.cls')
      });
    } finally {
      await runtime.dispose();
    }
  });
});
