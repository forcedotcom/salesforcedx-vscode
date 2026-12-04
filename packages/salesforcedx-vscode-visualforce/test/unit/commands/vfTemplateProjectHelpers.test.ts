/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import type { Mock } from 'vitest';
import * as vscode from 'vscode';
import { promptForVfTypeName } from '../../../src/commands/vfTemplateProjectHelpers';
import { nls } from '../../../src/messages';

it('validates trimmed Visualforce names and returns the trimmed name', async () => {
  const showInputBox = vscode.window.showInputBox as Mock;
  showInputBox.mockResolvedValueOnce('  My_Page  ');
  const name = await Effect.runPromise(
    promptForVfTypeName('Page name').pipe(
      Effect.provideService(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: { services: { PromptService: Effect.succeed({ considerUndefinedAsCancellation: Effect.succeed }) } }
        })
      } as unknown as ExtensionProviderService['Service'])
    ) as Effect.Effect<string, unknown>
  );
  expect(name).toBe('My_Page');
  const validate = showInputBox.mock.lastCall?.[0].validateInput as (value: string) => string | undefined;
  expect(validate('  My_Page  ')).toBeUndefined();
  expect(validate(` ${'A'.repeat(40)} `)).toBeUndefined();
  expect(validate('  ')).toBe(nls.localize('name_empty_error'));
  expect(validate(` ${'A'.repeat(41)} `)).toBe(nls.localize('name_max_length_error', 40));
  expect(validate(' My__Page ')).toBe(nls.localize('name_format_error'));
});
