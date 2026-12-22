/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { FsService, type SalesforceVSCodeServicesApiV2, SettingsService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { configureCoverage } from '../../../src/codecoverage/coveragePreferences';

const storage = URI.parse('memfs:/storage');
const setValue = vi.fn(() => Effect.void);
const readFile = vi.fn<() => Effect.Effect<string, Error>>(() => Effect.fail(new Error('missing')));
const safeWriteFile = vi.fn(() => Effect.void);
const layer = Layer.mergeAll(
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed({
      v2: { services: { SettingsService, FsService } }
    } as SalesforceVSCodeServicesApiV2)
  } as ExtensionProviderService['Service']),
  Layer.succeed(SettingsService, { setValue } as unknown as SettingsService['Service']),
  Layer.succeed(FsService, { readFile, safeWriteFile } as unknown as FsService['Service'])
);
const configure = () => configureCoverage(storage).pipe(Effect.provide(layer), Effect.runPromise);

describe('Web Console coverage defaults', () => {
  const original = { uiKind: vscode.env.uiKind, appName: vscode.env.appName };
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(vscode.env, { uiKind: vscode.UIKind.Web, appName: 'Web Console' });
  });
  afterEach(() => {
    Object.assign(vscode.env, original);
    vi.restoreAllMocks();
  });

  it('enables collection and highlighting on first use', async () => {
    const coverage = await configure();
    expect(setValue).toHaveBeenCalledWith(
      'salesforcedx-vscode-apex-testing',
      'retrieve-test-code-coverage',
      true,
      vscode.ConfigurationTarget.Workspace
    );
    expect(coverage?.highlightingEnabled).toBe(true);
    if (coverage) await Effect.runPromise(coverage.savePreference(false));
    expect(safeWriteFile).toHaveBeenCalledWith(Utils.joinPath(storage, 'coverage-highlighting'), 'false');
  });

  it.each(['globalValue', 'workspaceValue', 'workspaceFolderValue'])(
    'respects an explicit %s and saved highlighting preference',
    async key => {
      vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
        ...vscode.workspace.getConfiguration(),
        inspect: () => ({ key: 'retrieve-test-code-coverage', [key]: false })
      });
      readFile.mockReturnValueOnce(Effect.succeed('false'));
      expect((await configure())?.highlightingEnabled).toBe(false);
      expect(setValue).not.toHaveBeenCalled();
    }
  );

  it.each([
    [vscode.UIKind.Desktop, 'Web Console'],
    [vscode.UIKind.Web, 'Visual Studio Code'],
    [vscode.UIKind.Desktop, 'Visual Studio Code']
  ])('leaves UI %s in %s untouched', async (uiKind, appName) => {
    Object.assign(vscode.env, { uiKind, appName });
    expect(await configure()).toBeUndefined();
    expect(setValue).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });
});
