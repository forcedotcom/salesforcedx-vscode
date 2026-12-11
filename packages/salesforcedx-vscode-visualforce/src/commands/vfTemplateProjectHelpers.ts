/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { nls } from '../messages';

const VF_NAME_MAX_LENGTH = 40;

// VF names: start with letter, alphanumeric+underscore only, no trailing underscore,
// no consecutive underscores. Stricter than Apex class names.
// Reference: https://salesforce.stackexchange.com/questions/155078/name-error-in-visualforce-page
const validateVfTypeName = (value: string): string | undefined => {
  const name = value.trim();
  if (name.length === 0) return nls.localize('name_empty_error');
  if (name.length > VF_NAME_MAX_LENGTH) return nls.localize('name_max_length_error', VF_NAME_MAX_LENGTH);
  if (!/^[A-Za-z]([A-Za-z0-9]*(_[A-Za-z0-9]+)*)?$/.test(name)) return nls.localize('name_format_error');
  return undefined;
};

export const promptForVfTypeName: (
  prompt: string
) => Effect.Effect<
  string,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError,
  ExtensionProviderService | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('promptForVfTypeName')(function* (prompt: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt,
      validateInput: validateVfTypeName
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));
});
