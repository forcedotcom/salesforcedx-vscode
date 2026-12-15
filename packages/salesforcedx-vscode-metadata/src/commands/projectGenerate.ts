/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as SfTemplates from '@salesforce/templates';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { nls } from '../messages';

type ProjectTemplate = SfTemplates.ProjectTemplate;
type ComputeLanguage = SfTemplates.ComputeLanguage;
const ProjectTemplateSchema = Schema.Literals(SfTemplates.PROJECT_TEMPLATES);
const SupportedComputeLanguage = Schema.Literals(SfTemplates.COMPUTE_LANGUAGES);
const NonEmptyTrimmedString = Schema.String.check(Schema.isPattern(/\S/));
type ProjectGenerateArgs = {
  readonly projectTemplate?: ProjectTemplate;
  readonly projectName?: string;
  readonly projectUri?: string;
  readonly manifest?: boolean;
  readonly computeLanguage?: ComputeLanguage;
};

type ProjectTemplateItem = vscode.QuickPickItem & {
  readonly projectTemplate: ProjectTemplate;
};

type TemplateGroup = 'general' | 'internalApps' | 'externalApps' | 'other';

type TemplatePresentation = {
  readonly label: string;
  readonly detail?: string;
  readonly group: TemplateGroup;
};

/** Display text for known templates. Templates missing here still appear, under "Other" with their raw name. */
const TEMPLATE_PRESENTATION: Partial<Record<ProjectTemplate, TemplatePresentation>> = {
  standard: { label: nls.localize('project_generate_standard_template_display_text'), group: 'general' },
  empty: { label: nls.localize('project_generate_empty_template_display_text'), group: 'general' },
  analytics: { label: nls.localize('project_generate_analytics_template_display_text'), group: 'general' },
  agent: { label: nls.localize('project_generate_agent_template_display_text'), group: 'general' },
  compute: { label: nls.localize('project_generate_compute_template_display_text'), group: 'general' },
  reactinternalapp: {
    label: nls.localize('project_generate_react_internal_app_display_text'),
    detail: nls.localize('project_generate_react_b2e_template'),
    group: 'internalApps'
  },
  angularinternalapp: {
    label: nls.localize('project_generate_angular_internal_app_display_text'),
    detail: nls.localize('project_generate_angular_b2e_template'),
    group: 'internalApps'
  },
  vueinternalapp: {
    label: nls.localize('project_generate_vue_internal_app_display_text'),
    detail: nls.localize('project_generate_vue_b2e_template'),
    group: 'internalApps'
  },
  reactexternalapp: {
    label: nls.localize('project_generate_react_external_app_display_text'),
    detail: nls.localize('project_generate_react_b2x_template'),
    group: 'externalApps'
  },
  angularexternalapp: {
    label: nls.localize('project_generate_angular_external_app_display_text'),
    detail: nls.localize('project_generate_angular_b2x_template'),
    group: 'externalApps'
  },
  vueexternalapp: {
    label: nls.localize('project_generate_vue_external_app_display_text'),
    detail: nls.localize('project_generate_vue_b2x_template'),
    group: 'externalApps'
  }
};

const GROUP_ORDER: readonly TemplateGroup[] = ['general', 'internalApps', 'externalApps', 'other'];

const GROUP_SEPARATOR_LABELS: Record<Exclude<TemplateGroup, 'general'>, string> = {
  internalApps: nls.localize('project_generate_separator_internal_apps'),
  externalApps: nls.localize('project_generate_separator_external_apps'),
  other: nls.localize('project_generate_separator_other')
};

/** Builds picker items from the templates package's list, grouped and in package order within each group. */
export const buildTemplateItems = (templates: readonly ProjectTemplate[]): vscode.QuickPickItem[] => {
  const items = templates
    // Native Mobile has its own command.
    .filter(template => template !== 'nativemobile')
    .map(template => {
      const presentation = TEMPLATE_PRESENTATION[template];
      const item: ProjectTemplateItem = {
        label: presentation?.label ?? template,
        ...(presentation?.detail ? { detail: presentation.detail } : {}),
        projectTemplate: template
      };
      return { group: presentation?.group ?? 'other', item };
    });
  return GROUP_ORDER.flatMap(group => {
    const groupItems = items.filter(entry => entry.group === group).map(entry => entry.item);
    return groupItems.length === 0 || group === 'general'
      ? groupItems
      : [{ label: GROUP_SEPARATOR_LABELS[group], kind: vscode.QuickPickItemKind.Separator }, ...groupItems];
  });
};

const isProjectTemplateItem = (item: vscode.QuickPickItem): item is ProjectTemplateItem => 'projectTemplate' in item;

type ComputeLanguageItem = vscode.QuickPickItem & {
  readonly computeLanguage: ComputeLanguage;
};

const COMPUTE_LANGUAGE_LABELS: Record<ComputeLanguage, string> = {
  node: nls.localize('project_generate_compute_language_node_text'),
  python: nls.localize('project_generate_compute_language_python_text')
};

const isComputeLanguageItem = (item: vscode.QuickPickItem): item is ComputeLanguageItem => 'computeLanguage' in item;

const promptForComputeLanguage = Effect.fn('projectGenerate.promptForComputeLanguage')(function* (
  initialComputeLanguage?: ComputeLanguage
) {
  if (isNotUndefined(initialComputeLanguage)) {
    return yield* Schema.decodeUnknownEffect(SupportedComputeLanguage)(initialComputeLanguage);
  }
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showQuickPick(
      SfTemplates.COMPUTE_LANGUAGES.map(
        (computeLanguage): ComputeLanguageItem => ({
          label: COMPUTE_LANGUAGE_LABELS[computeLanguage],
          computeLanguage
        })
      ),
      { placeHolder: nls.localize('project_generate_compute_language_prompt') }
    )
  ).pipe(
    Effect.map(selection => (selection && isComputeLanguageItem(selection) ? selection.computeLanguage : undefined)),
    Effect.flatMap(promptService.considerUndefinedAsCancellation)
  );
});

const promptForTemplate = Effect.fn('projectGenerate.promptForTemplate')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* Effect.promise(() =>
    vscode.window.showQuickPick(buildTemplateItems(SfTemplates.PROJECT_TEMPLATES))
  ).pipe(
    Effect.map(selection => (selection && isProjectTemplateItem(selection) ? selection.projectTemplate : undefined)),
    Effect.flatMap(promptService.considerUndefinedAsCancellation)
  );
});

const promptForProjectName = Effect.fn('projectGenerate.promptForProjectName')(function* (initialProjectName?: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* (
    isNotUndefined(initialProjectName) && Schema.is(NonEmptyTrimmedString)(initialProjectName.trim())
      ? Effect.succeed(initialProjectName)
      : Effect.promise(() =>
          vscode.window.showInputBox({
            prompt: nls.localize('parameter_gatherer_enter_project_name')
          })
        )
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));
});

const promptForParentFolder = Effect.fn('projectGenerate.promptForParentFolder')(function* (
  initialProjectUri?: string
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  return yield* isNotUndefined(initialProjectUri) && Schema.is(NonEmptyTrimmedString)(initialProjectUri.trim())
    ? Effect.succeed(URI.file(initialProjectUri))
    : Effect.promise(() =>
        vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: nls.localize('project_generate_open_dialog_create_label')
        })
      ).pipe(Effect.flatMap(promptService.considerEmptySelectionAsCancellation), Effect.map(Arr.headNonEmpty));
});

export const sfProjectGenerateCommand = Effect.fn('sfProjectGenerateCommand')(function* (
  args: ProjectGenerateArgs | undefined
) {
  const projectTemplate = yield* isNotUndefined(args?.projectTemplate)
    ? Schema.decodeUnknownEffect(ProjectTemplateSchema)(args.projectTemplate)
    : promptForTemplate();
  const computeLanguage =
    projectTemplate === 'compute' ? yield* promptForComputeLanguage(args?.computeLanguage) : undefined;
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fsService = yield* api.v2.services.FsService;
  const promptService = yield* api.v2.services.PromptService;

  const projectName = yield* promptForProjectName(args?.projectName);
  const parentUri = yield* promptForParentFolder(args?.projectUri);
  const projectDirUri = Utils.joinPath(parentUri, projectName);
  const cwd = yield* fsService.uriToPath(parentUri);

  yield* Effect.annotateCurrentSpan({
    projectTemplate,
    manifest: args?.manifest ?? false,
    ...(isNotUndefined(computeLanguage) ? { computeLanguage } : {})
  });

  yield* promptService.ensureMetadataOverwriteOrThrow({ uris: [projectDirUri] });

  yield* api.v2.services.TemplateService.use(service =>
    service.create({
      cwd,
      templateType: api.v2.services.TemplateType.Project,
      options: {
        projectname: projectName,
        template: projectTemplate,
        defaultpackagedir: 'force-app',
        manifest: args?.manifest ?? false,
        ...(isNotUndefined(computeLanguage) ? { computeLanguage } : {})
      }
    })
  ).pipe(promptService.withProgress(nls.localize('project_generate_text')));

  return yield* Effect.promise(() => vscode.commands.executeCommand('vscode.openFolder', projectDirUri));
});
