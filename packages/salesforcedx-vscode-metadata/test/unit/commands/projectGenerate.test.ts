/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { PROJECT_TEMPLATES, type ProjectTemplate } from '@salesforce/templates';
import { FsService, HashableUri, PromptService, TemplateService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';
import { buildTemplateItems, sfProjectGenerateCommand } from '../../../src/commands/projectGenerate';

const separatorLabels = (items: vscode.QuickPickItem[]) =>
  items.filter(item => item.kind === vscode.QuickPickItemKind.Separator).map(item => item.label);

const templatesOf = (items: vscode.QuickPickItem[]) =>
  items.flatMap(item => ('projectTemplate' in item ? [item.projectTemplate] : []));

describe('projectGenerate buildTemplateItems', () => {
  it('groups the SDK templates in package order without Native Mobile or Compute', () => {
    const items = buildTemplateItems(PROJECT_TEMPLATES);

    expect(templatesOf(items)).toEqual([
      'standard',
      'empty',
      'analytics',
      'agent',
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

it('rejects Compute passed directly to the command before requesting Services', async () => {
  await expect(
    sfProjectGenerateCommand({ projectTemplate: 'compute' }).pipe(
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
