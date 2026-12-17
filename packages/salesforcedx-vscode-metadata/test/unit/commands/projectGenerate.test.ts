/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { PROJECT_TEMPLATES, TemplateType, type ProjectTemplate } from '@salesforce/templates';
import {
  FsService,
  HashableUri,
  PromptService,
  type SalesforceVSCodeServicesApiV2,
  TemplateService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';
import { buildTemplateItems, sfProjectGenerateCommand } from '../../../src/commands/projectGenerate';

const separatorLabels = (items: vscode.QuickPickItem[]) =>
  items.filter(item => item.kind === vscode.QuickPickItemKind.Separator).map(item => item.label);

const templatesOf = (items: vscode.QuickPickItem[]) =>
  items.flatMap(item => ('projectTemplate' in item ? [item.projectTemplate] : []));

describe('projectGenerate buildTemplateItems', () => {
  it('groups the SDK templates in package order without Native Mobile', () => {
    const items = buildTemplateItems(PROJECT_TEMPLATES);

    expect(templatesOf(items)).toEqual([
      'standard',
      'empty',
      'analytics',
      'agent',
      'compute',
      'reactinternalapp',
      'angularinternalapp',
      'vueinternalapp',
      'reactexternalapp',
      'angularexternalapp',
      'vueexternalapp'
    ]);
    expect(separatorLabels(items)).toEqual(['Internal Apps', 'External Apps']);
  });

  it.each<[ProjectTemplate, string, string]>([
    ['vueinternalapp', 'Vue Internal App', 'For employees (Salesforce login)'],
    ['vueexternalapp', 'Vue External App', 'For users signing in outside your org']
  ])('shows the localized label and detail for %s', (template, label, detail) => {
    const item = buildTemplateItems([template]).find(i => 'projectTemplate' in i);

    expect(item).toMatchObject({ label, detail });
  });

  it('shows Compute in the general group without a separator', () => {
    const items = buildTemplateItems(['compute']);
    const item = items.find(i => 'projectTemplate' in i);

    expect(item).toMatchObject({ label: 'Compute', projectTemplate: 'compute' });
    expect(separatorLabels(items)).toEqual([]);
  });

  it('lists a template it has no display text for under Other with its raw name', () => {
    // A future template added to @salesforce/templates before this extension knows about it
    const unknown = 'sveltecommunityapp' as ProjectTemplate;
    const items = buildTemplateItems(['standard', unknown]);

    expect(separatorLabels(items)).toEqual(['Other']);
    expect(items.at(-1)).toMatchObject({ label: 'sveltecommunityapp', projectTemplate: unknown });
  });

  it('omits separators for empty groups', () => {
    expect(separatorLabels(buildTemplateItems(['standard', 'empty']))).toEqual([]);
  });
});

describe('sfProjectGenerateCommand compute template', () => {
  const create = vi.fn((_params: unknown) => Effect.succeed({}));
  const identityProgress =
    () =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect;

  const runWithArgs = (args: Parameters<typeof sfProjectGenerateCommand>[0]) =>
    Effect.runPromise(
      sfProjectGenerateCommand(args).pipe(
        Effect.provideService(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: { services: { FsService, PromptService, TemplateService, TemplateType } }
          } as unknown as SalesforceVSCodeServicesApiV2)
        }),
        Effect.provideService(FsService, {
          uriToPath: (uri: { readonly fsPath: string }) => Effect.succeed(uri.fsPath),
          HashableUri
        } as unknown as FsService['Service']),
        Effect.provideService(PromptService, {
          considerUndefinedAsCancellation: Effect.succeed,
          ensureMetadataOverwriteOrThrow: () => Effect.void,
          withProgress: identityProgress,
          withProgressReporting: identityProgress,
          withCancellableProgress: identityProgress,
          withCancellableProgressReporting: identityProgress
        } as unknown as PromptService['Service']),
        Effect.provideService(TemplateService, { create } as unknown as TemplateService['Service'])
      )
    );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes computeLanguage from args without prompting for it', async () => {
    await runWithArgs({
      projectTemplate: 'compute',
      computeLanguage: 'python',
      projectName: 'ComputeProj',
      projectUri: '/tmp'
    });

    expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ template: 'compute', computeLanguage: 'python' })
      })
    );
  });

  it('prompts for the compute language when none is passed', async () => {
    (vscode.window.showQuickPick as VitestMock).mockResolvedValue({ label: 'Python', computeLanguage: 'python' });

    await runWithArgs({ projectTemplate: 'compute', projectName: 'ComputeProj', projectUri: '/tmp' });

    expect(vscode.window.showQuickPick).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ computeLanguage: 'node' }),
        expect.objectContaining({ computeLanguage: 'python' })
      ]),
      expect.objectContaining({ placeHolder: expect.stringContaining('compute starter app') })
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ computeLanguage: 'python' }) })
    );
  });

  it('does not prompt for a compute language for non-compute templates', async () => {
    await runWithArgs({ projectTemplate: 'standard', projectName: 'StdProj', projectUri: '/tmp' });

    expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ template: 'standard' }) })
    );
    const params = create.mock.calls[0]?.[0] as { readonly options: Record<string, unknown> };
    expect(params.options).not.toHaveProperty('computeLanguage');
  });

  it('rejects an invalid computeLanguage passed directly before requesting Services', async () => {
    await expect(
      sfProjectGenerateCommand({ projectTemplate: 'compute', computeLanguage: 'ruby' as never }).pipe(
        Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.die('Services were requested') }),
        Effect.provide([
          Layer.mock(FsService, { HashableUri }),
          Layer.mock(PromptService, {
            withProgress: vi.fn(),
            withProgressReporting: vi.fn(),
            withCancellableProgress: vi.fn(),
            withCancellableProgressReporting: vi.fn()
          }),
          Layer.mock(TemplateService, {})
        ]),
        Effect.flip,
        Effect.runPromise
      )
    ).resolves.toMatchObject({ _tag: 'SchemaError' });
  });
});
