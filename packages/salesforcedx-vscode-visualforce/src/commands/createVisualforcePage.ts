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
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { nls } from '../messages';
import { promptForVfTypeName } from './vfTemplateProjectHelpers';

const VF_PAGE_TEMPLATE_DESCRIPTIONS: Record<string, string> = {
  DefaultVFPage: nls.localize('vf_page_default_template_description')
};

const promptForTemplate = Effect.fn('promptForVisualforcePageTemplate')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;

  const customTemplateNames = yield* api.v2.services.TemplateService.use(service =>
    service.getCustomTemplateNames('visualforcepage', '.page')
  );
  if (customTemplateNames.length === 0) {
    return 'DefaultVFPage';
  }

  const promptService = yield* api.v2.services.PromptService;
  const builtInNames = yield* api.v2.services.TemplateService.use(service =>
    service.getBuiltInTemplateNames('visualforcepage', /\.page$/)
  );
  const builtInItems = builtInNames.map(label => ({ label, description: VF_PAGE_TEMPLATE_DESCRIPTIONS[label] ?? '' }));
  const customItems = customTemplateNames.map(label => ({ label, description: '' }));
  const customNameSet = new Set(customTemplateNames);
  const nonOverriddenBuiltInItems = builtInItems.filter(item => !customNameSet.has(item.label));

  const items: vscode.QuickPickItem[] = [
    { kind: vscode.QuickPickItemKind.Separator, label: nls.localize('vf_builtin_templates_label') },
    ...nonOverriddenBuiltInItems,
    { kind: vscode.QuickPickItemKind.Separator, label: nls.localize('vf_custom_templates_label') },
    ...customItems
  ];

  return yield* Effect.promise(() =>
    vscode.window.showQuickPick<vscode.QuickPickItem>(items, { placeHolder: nls.localize('template_type_prompt') })
  ).pipe(
    Effect.flatMap(choice => promptService.considerUndefinedAsCancellation(choice)),
    Effect.map(selected => selected.label)
  );
});

export const createVisualforcePageCommand: (
  arg?: URI | undefined
) => Effect.Effect<
  undefined,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError
  | Declarationsalesforcevscodeservicesv2.TemplateReadError
  | Declarationsalesforcevscodeservicesv2.ProjectError
  | Declarationsalesforcevscodeservicesv2.FsServiceError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.PromptService
  | Declarationsalesforcevscodeservicesv2.TemplateService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.WorkspaceService
  | Declarationsalesforcevscodeservicesv2.FsService
  | Declarationsalesforcevscodeservicesv2.ChannelService
> = Effect.fn('createVisualforcePageCommand')(function* (arg?: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const project = yield* api.v2.services.ProjectService.use(service => service.getSfProject());
  const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());

  const template = yield* promptForTemplate();
  const pageName = yield* promptForVfTypeName(nls.localize('vf_page_name_prompt'));

  const defaultUri = Utils.joinPath(workspaceInfo.uri, project.getDefaultPackage().path, 'main', 'default', 'pages');

  const outputDirUri =
    arg ??
    (yield* promptService.promptForOutputDir({
      defaultUri,
      pickerPlaceHolder: nls.localize('output_dir_prompt')
    }));

  const uris = [`${pageName}.page`, `${pageName}.page-meta.xml`].map(f => Utils.joinPath(outputDirUri, f));
  const fsService = yield* api.v2.services.FsService;
  const cwd = yield* fsService.uriToPath(workspaceInfo.uri);
  yield* promptService.ensureMetadataOverwriteOrThrow({ uris });

  yield* api.v2.services.TemplateService.use(service =>
    service.create({
      cwd,
      templateType: api.v2.services.TemplateType.VisualforcePage,
      outputdir: outputDirUri,
      options: { pagename: pageName, label: pageName, template }
    })
  );

  const channelService = yield* api.v2.services.ChannelService;
  yield* channelService.appendToChannel(nls.localize('vf_generate_page_success'));
  yield* fsService.showTextDocument(uris[0]);

  return undefined;
});
