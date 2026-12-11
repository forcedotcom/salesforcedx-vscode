/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { hasFileNameCollision } from '@salesforce/salesforcedx-lightning-lsp-common';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { nls } from '../messages';

const LwcComponentNameSchema = Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z0-9_]*$/));

export type PromptForLwcNameOptions = {
  /** Project-wide LWC + Aura component names (lowercase) for cross-bundle collision detection. */
  readonly existingNames: ReadonlySet<string>;
  /** When set, the input box is pre-filled with this value (rename flow). */
  readonly initialValue?: string;
  /** When set, validates against bundle-internal file-name collisions (rename flow). */
  readonly bundleFileNames?: readonly string[];
};

export const validateLwcName = (value: string, opts: PromptForLwcNameOptions): string | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return nls.localize('lwc_component_name_empty_error');
  if (!Schema.is(LwcComponentNameSchema)(trimmed)) return nls.localize('lwc_component_name_format_error');
  if (opts.existingNames.has(trimmed.toLowerCase())) return nls.localize('component_input_dup_error');
  if (opts.bundleFileNames && hasFileNameCollision(opts.bundleFileNames, trimmed)) {
    return nls.localize('rename_component_input_dup_file_name_error');
  }
  return undefined;
};

export const promptForLwcName: (
  opts: PromptForLwcNameOptions
) => Effect.Effect<
  string,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError,
  Declarationsalesforcevscodeservicesv2.PromptService | ExtensionProviderService
> = Effect.fn('promptForLwcName')(function* (opts: PromptForLwcNameOptions) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showInputBox({
      value: opts.initialValue,
      prompt: nls.localize('lwc_component_name_prompt'),
      placeHolder: nls.localize('lwc_component_name_placeholder'),
      validateInput: (value: string) => validateLwcName(value, opts)
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));
});
