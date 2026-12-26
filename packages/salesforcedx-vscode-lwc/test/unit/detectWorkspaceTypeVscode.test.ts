/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { detectWorkspaceHelper } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import * as path from 'node:path';
import { FileType, workspace, type FileStat } from 'vscode';
import { URI } from 'vscode-uri';

const mockDetectWorkspaceHelper = vi.fn<typeof detectWorkspaceHelper>();
vi.mock(import('@salesforce/salesforcedx-lightning-lsp-common'), async importOriginal => ({
  ...(await importOriginal()),
  detectWorkspaceHelper: (...args: Parameters<typeof detectWorkspaceHelper>) => mockDetectWorkspaceHelper(...args)
}));

import { detectWorkspaceType } from '../../src/detectWorkspaceTypeVscode';

const run = (workspaceRoots: string[]) => Effect.runPromise(detectWorkspaceType(workspaceRoots));

describe('detectWorkspaceType', () => {
  beforeEach(() => {
    mockDetectWorkspaceHelper.mockReset();
    vi.mocked(workspace.fs.stat).mockReset();
  });

  it('returns UNKNOWN for empty workspaceRoots', async () => {
    expect(await run([])).toBe('UNKNOWN');
    expect(mockDetectWorkspaceHelper).not.toHaveBeenCalled();
  });

  it('delegates to detectWorkspaceHelper for single root', async () => {
    mockDetectWorkspaceHelper.mockResolvedValueOnce('SFDX');
    expect(await run(['/root'])).toBe('SFDX');
    expect(mockDetectWorkspaceHelper).toHaveBeenCalledTimes(1);
    expect(mockDetectWorkspaceHelper).toHaveBeenCalledWith('/root', expect.anything());
  });

  it.skipIf(process.platform === 'win32')(
    'preserves literal backslashes in POSIX relative workspace paths',
    async () => {
      mockDetectWorkspaceHelper.mockImplementation(async (root, fs) => {
        await fs.fileExists(path.join(root, 'sfdx-project.json'));
        return 'SFDX';
      });
      vi.mocked(workspace.fs.stat).mockResolvedValue({ type: FileType.File } as FileStat);

      await run(['repo\\demo']);

      expect(vi.mocked(workspace.fs.stat).mock.calls[0][0].toString()).toBe(
        URI.file(path.join(process.cwd(), 'repo\\demo', 'sfdx-project.json')).toString()
      );
    }
  );

  it('returns CORE_PARTIAL when all roots are CORE_PARTIAL', async () => {
    mockDetectWorkspaceHelper.mockResolvedValue('CORE_PARTIAL');
    expect(await run(['/a', '/b', '/c'])).toBe('CORE_PARTIAL');
    expect(mockDetectWorkspaceHelper).toHaveBeenCalledTimes(3);
  });

  it('returns UNKNOWN when any root is not CORE_PARTIAL (multi-root)', async () => {
    mockDetectWorkspaceHelper.mockResolvedValueOnce('CORE_PARTIAL').mockResolvedValueOnce('SFDX');
    expect(await run(['/a', '/b'])).toBe('UNKNOWN');
  });

  it('short-circuits on first non-CORE_PARTIAL root', async () => {
    mockDetectWorkspaceHelper.mockResolvedValueOnce('UNKNOWN');
    expect(await run(['/a', '/b'])).toBe('UNKNOWN');
    expect(mockDetectWorkspaceHelper).toHaveBeenCalledTimes(1);
  });
});
