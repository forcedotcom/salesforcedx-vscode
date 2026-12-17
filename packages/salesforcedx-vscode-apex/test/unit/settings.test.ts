/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import { SettingsService, type SalesforceVSCodeServicesApiV2 } from '@salesforce/vscode-services/v2';
import {
  apexLanguageServerSettings,
  getLanguageServerCapabilityPolicy,
  retrieveEnableSyncInitJobs
} from '../../src/settings';

describe('settings Unit Tests.', () => {
  const getValue = vi.fn();
  const settingsService = SettingsService.of({ getValue, getValueOrElse: getValue } as never);
  const run = <A, E>(effect: Effect.Effect<A, E, ExtensionProviderService | SettingsService>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: { services: { SettingsService } }
          } as unknown as SalesforceVSCodeServicesApiV2)
        } as unknown as ExtensionProviderService['Service']),
        Effect.provideService(SettingsService, settingsService)
      )
    );

  beforeEach(() => {
    getValue.mockReset();
  });

  it('Should be able to get retrieveEnableSyncInitJobs setting.', async () => {
    getValue.mockReturnValue(Effect.succeed(true));

    const result = await run(retrieveEnableSyncInitJobs());
    expect(result).toBe(true);
    expect(getValue).toHaveBeenCalledWith('salesforcedx-vscode-apex', 'wait-init-jobs', true);
  });

  it('joins apex language server method annotations.', async () => {
    getValue.mockReturnValue(Effect.succeed(['AuraEnabled', 'UserDefinedModifier', 'UserDefinedModifier']));

    const result = await run(apexLanguageServerSettings());
    expect(result.apexActionMethodAnnotations.split(',').toSorted()).toEqual(['AuraEnabled', 'UserDefinedModifier']);
    expect(getValue).toHaveBeenCalledWith('salesforcedx-vscode-apex', 'apexoas.aa.method.annotations', []);
  });

  it('maps explicit capability states to enabled policy states', async () => {
    getValue.mockImplementation((_section: string, key: string) =>
      Effect.succeed(
        key === 'advanced.capabilities.hover'
          ? 'disabled'
          : key === 'advanced.capabilities.documentSymbols'
            ? 'disabled'
            : key === 'advanced.capabilities.codeLenses'
              ? 'disabled'
              : 'enabled'
      )
    );

    const result = await run(getLanguageServerCapabilityPolicy());

    expect(result).toEqual({
      lsp: expect.objectContaining({ provideCodeLenses: false, provideHover: false, provideDefinition: true })
    });
    expect(getValue).toHaveBeenCalledWith('salesforcedx-vscode-apex', 'advanced.capabilities.hover');
  });
});
