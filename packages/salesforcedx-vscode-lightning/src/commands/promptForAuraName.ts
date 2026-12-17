/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MessageKey } from '../messages/i18n';
import { ExtensionProviderService, LetterStartNameSchema } from '@salesforce/effect-ext-utils';
import { hasFileNameCollision } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { nls } from '../messages';

const AuraComponentNameSchema = Schema.Trim.pipe(
  Schema.check(Schema.isMinLength(1, { message: nls.localize('aura_component_name_empty_error') })),
  Schema.decodeTo(LetterStartNameSchema.annotate({ message: nls.localize('aura_component_name_format_error') }))
);

export type PromptForAuraNameOptions = {
  /** Project-wide LWC + Aura component names (lowercase) for cross-bundle collision detection. */
  readonly existingNames?: ReadonlySet<string>;
  /** When set, the input box is pre-filled with this value (rename flow). */
  readonly initialValue?: string;
  /** When set, validates against bundle-internal file-name collisions (rename flow). */
  readonly bundleFileNames?: readonly string[];
  /** i18n key for the input-box prompt; defaults to the Aura component wording. */
  readonly promptKey?: MessageKey;
};

export const promptForAuraName = Effect.fn('promptForAuraName')(function* (opts: PromptForAuraNameOptions = {}) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showInputBox({
      value: opts.initialValue,
      prompt: nls.localize(opts.promptKey ?? 'aura_component_name_prompt'),
      validateInput: (value: string) =>
        Schema.decodeUnknownResult(AuraComponentNameSchema)(value).pipe(
          Result.match({
            onFailure: error => error.message,
            onSuccess: trimmed => {
              if (opts.existingNames?.has(trimmed.toLowerCase()) === true)
                return nls.localize('component_input_dup_error');
              if (isNotUndefined(opts.bundleFileNames) && hasFileNameCollision(opts.bundleFileNames, trimmed)) {
                return nls.localize('rename_component_input_dup_file_name_error');
              }
              return undefined;
            }
          })
        )
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));
});
