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
import { LineBreakpointMetadataService } from '../../../src/services/lineBreakpointMetadataService';

const setPlatform = (platform: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: platform });

describe('LineBreakpointMetadataService', () => {
  const originalPlatform = process.platform;
  const getLineBreakpointInfo = vi.fn();
  const callOrder: string[] = [];

  beforeEach(() => {
    callOrder.length = 0;
    (vscode.workspace.openTextDocument as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      callOrder.push('openTextDocument');
      return undefined;
    });
    (vscode.extensions.getExtension as ReturnType<typeof vi.fn>).mockReturnValue({
      activate: vi.fn().mockImplementation(async () => {
        callOrder.push('activateLanguageServer');
        return { client: { getLineBreakpointInfo } };
      })
    });
  });

  afterEach(() => setPlatform(originalPlatform));

  it('requests Windows metadata with the protocol-normalized URI', async () => {
    setPlatform('win32');
    getLineBreakpointInfo.mockResolvedValue([]);
    const uri = URI.file('c:\\workspace\\force-app\\main\\default\\classes\\Example.cls');
    const runtime = ManagedRuntime.make(LineBreakpointMetadataService.layer);
    try {
      await runtime.runPromise(Effect.flatMap(LineBreakpointMetadataService, service => service.ensure([uri])));

      expect(getLineBreakpointInfo).toHaveBeenCalledWith(uri.toString().replace('%3A', ':'));
      expect(callOrder).toEqual(['activateLanguageServer', 'openTextDocument']);
    } finally {
      await runtime.dispose();
    }
  });
});
