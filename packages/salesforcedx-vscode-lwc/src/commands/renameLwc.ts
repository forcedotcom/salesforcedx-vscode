/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  AURA_TYPE,
  bundleFilePattern,
  getBundleKind,
  getBundleUri,
  LWC_TYPE,
  normalizeComponentName,
  NotInBundleError,
  TEST_FOLDER
} from '@salesforce/salesforcedx-lightning-lsp-common';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { nls } from '../messages';
import { promptForLwcName } from './promptForLwcName';

/** Explorer context-menu dispatch passes (clickedUri, selectedUris[]). For compact folders the
 * clickedUri is the visual chain's deepest *displayed* segment, not the actual leaf — the bundle
 * URI is in selectedUris[0]. Prefer the selected URI when present. */
export const renameLwcCommand: (
  sourceUri?: URI | undefined,
  selectedUris?: readonly URI[] | undefined
) => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError
  | Declarationsalesforcevscodeservicesv2.ComponentSetBuildError
  | Declarationsalesforcevscodeservicesv2.FsServiceError
  | NotInBundleError,
  | Declarationsalesforcevscodeservicesv2.ComponentSetService
  | Declarationsalesforcevscodeservicesv2.EditorService
  | Declarationsalesforcevscodeservicesv2.FsService
  | Declarationsalesforcevscodeservicesv2.LightningComponentService
  | Declarationsalesforcevscodeservicesv2.PromptService
  | ExtensionProviderService
> = Effect.fn('renameLwcCommand')(function* (sourceUri?: URI, selectedUris?: readonly URI[]) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  const editorService = yield* api.v2.services.EditorService;
  const promptService = yield* api.v2.services.PromptService;
  const componentSetService = yield* api.v2.services.ComponentSetService;
  const lightningComponentService = yield* api.v2.services.LightningComponentService;

  const resolvedSource = yield* promptService.considerUndefinedAsCancellation(
    selectedUris?.[0] ??
      sourceUri ??
      (yield* editorService.getActiveEditorUri().pipe(Effect.option, Effect.map(Option.getOrUndefined)))
  );
  const bundleUri = yield* Option.match(getBundleUri(resolvedSource), {
    onNone: () =>
      Effect.fail(
        new NotInBundleError({
          sourceUri: resolvedSource.toString(),
          message: 'Source path is not within an lwc bundle'
        })
      ),
    onSome: Effect.succeed
  });
  yield* Effect.succeed(getBundleKind(bundleUri)).pipe(
    Effect.filterOrFail(
      kind => kind === 'lwc',
      () =>
        new NotInBundleError({
          sourceUri: resolvedSource.toString(),
          message: 'Source path is not within an lwc bundle'
        })
    )
  );

  const oldName = Utils.basename(bundleUri);

  // Pre-build a project-wide ComponentSet filtered to LWC + Aura. Used by validateInput
  // for case-insensitive collision check across all packageDirectories.
  const existingNames = new Set(
    Array.from(
      (yield* componentSetService.getComponentSetFromProjectDirectories({
        metadataMembers: [
          { type: LWC_TYPE, fullName: '*' },
          { type: AURA_TYPE, fullName: '*' }
        ]
      })).getSourceComponents()
    ).map(c => c.fullName.toLowerCase())
  );

  // Materialize all bundle filenames (including __tests__) for the within-bundle collision check
  const bundleFileNames = (yield* fsService.readDirectory(bundleUri).pipe(
    Effect.flatMap(top =>
      Effect.gen(function* () {
        const testDir = top.find(c => Utils.basename(c) === TEST_FOLDER);
        const tests = testDir ? yield* fsService.readDirectory(testDir) : [];
        return [...top, ...tests];
      })
    )
  )).map(uri => Utils.basename(uri));

  const newName = normalizeComponentName(
    yield* promptForLwcName({ existingNames, initialValue: oldName, bundleFileNames }),
    'lwc'
  );

  const oldMainFile =
    bundleFileNames.find(
      f => bundleFilePattern(oldName, 'lwc').test(f) && /\.(ts|js)$/.test(f) && !f.includes('.test.')
    ) ?? `${oldName}.js`;
  const oldMainUri = Utils.joinPath(bundleUri, oldMainFile);

  const newBundleUri = yield* lightningComponentService.renameBundle({ bundleUri, oldName, newName, kind: 'lwc' });

  const newMainUri = Utils.joinPath(newBundleUri, oldMainFile.replace(oldName, newName));
  const activeUri = yield* editorService.getActiveEditorUri().pipe(Effect.option);
  if (Option.isSome(activeUri) && activeUri.value.toString() === oldMainUri.toString()) {
    yield* fsService.showTextDocument(newMainUri, { preview: false });
  }

  void vscode.window.showWarningMessage(nls.localize('rename_component_warning'));
});
