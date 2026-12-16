/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { AuraMarkupConfiguration } from '@salesforce/salesforcedx-aura-language-server/configuration';
import { relativePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { RelativePattern, workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { auraDiscoveryGlob } from './auraFileChanges';

const ProjectConfig = Schema.Struct({ packageDirectories: Schema.Struct({ path: Schema.String }).pipe(Schema.Array) });
const MissingFile = Schema.Struct({ code: Schema.Literal('FileNotFound') });

export const readOptional = Effect.fn('aura:readOptional')(function* (uri: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  return yield* (yield* api.v2.services.FsService).readFile(uri).pipe(
    Effect.map(Option.some),
    Effect.catchTag('FsServiceError', error =>
      Schema.is(MissingFile)(error.cause) ? Effect.succeed(Option.none<string>()) : Effect.fail(error)
    )
  );
});

const auraProjectServices = ExtensionProviderService.pipe(
  Effect.flatMap(provider => provider.getServicesApi),
  Effect.flatMap(api =>
    Effect.all({
      fs: api.v2.services.FsService,
      project: api.v2.services.ProjectService,
      channel: api.v2.services.ChannelService
    })
  )
);

/** Resolve the packaged Aura contract's workspace copy for a namespace root. */
export const auraDeclarationUri = Effect.fn('aura:declarationUri')(function* (root: URI) {
  const folder = workspace.getWorkspaceFolder(root);
  if (isNotUndefined(folder) && folder.index > 0) {
    return Utils.joinPath(folder.uri, '.sfdx/typings/aura/aura.d.ts');
  }
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const project = yield* api.v2.services.ProjectService;
  return Utils.joinPath(yield* project.getStateFolder(), 'typings/aura/aura.d.ts');
});

export const discoverAuraProjects = Effect.fn('aura:discoverProjects')(function* () {
  const { fs, project, channel } = yield* auraProjectServices;
  const folders = workspace.workspaceFolders ?? [];
  const packageDirectoriesByFolder = yield* Effect.forEach(folders, folder =>
    readOptional(Utils.joinPath(folder.uri, 'sfdx-project.json')).pipe(
      Effect.flatMap(content =>
        Option.match(content, {
          onNone: () => Effect.succeed({ uris: [folder.uri], isSalesforce: false }),
          onSome: text =>
            Schema.decodeUnknownEffect(Schema.fromJsonString(ProjectConfig))(text).pipe(
              Effect.map(config => ({
                uris: config.packageDirectories.map(directory => Utils.resolvePath(folder.uri, directory.path)),
                isSalesforce: true
              }))
            )
        })
      ),
      Effect.tapError(error =>
        channel.appendToChannel(
          `Aura: cannot discover package directories for ${folder.uri.toString()}: ${String(error)}`
        )
      )
    )
  );
  const packageDirectoryUris = packageDirectoriesByFolder.flatMap(folder => folder.uris);
  const markupFileUris = yield* Effect.forEach(packageDirectoryUris, folder =>
    fs.findFiles(new RelativePattern(folder, auraDiscoveryGlob))
  );
  const auraBundleUris = [
    ...new Map(
      markupFileUris.flat().map(uri => {
        const bundle = Utils.dirname(uri);
        return [bundle.toString(), bundle] as const;
      })
    ).values()
  ];
  const auraNamespaceRootUris = [
    ...new Map(
      auraBundleUris.map(bundle => {
        const root = Utils.dirname(bundle);
        return [root.toString(), root] as const;
      })
    ).values()
  ];
  // Services already returns false for empty and non-Salesforce workspaces.
  const isSalesforce = yield* project.isSalesforceProject();
  const coreMarkers = yield* Effect.forEach(folders, folder =>
    readOptional(Utils.joinPath(folder.uri, 'workspace-user.xml'))
  );
  const workspaceType = Match.value({
    isSalesforce: isSalesforce || packageDirectoriesByFolder.some(folder => folder.isSalesforce),
    coreAll: coreMarkers.some(Option.isSome),
    hasRoots: auraNamespaceRootUris.length > 0
  }).pipe(
    Match.when({ isSalesforce: true }, () => 'SFDX' as const),
    Match.when({ coreAll: true }, () => 'CORE_ALL' as const),
    Match.when({ hasRoots: true }, () => 'CORE_PARTIAL' as const),
    Match.orElse(() => 'UNKNOWN' as const)
  );
  const auraNamespaceRoots: AuraMarkupConfiguration['auraNamespaceRoots'] = auraNamespaceRootUris.map(uri =>
    Object.freeze({
      uri: uri.toString(),
      namespace: Utils.basename(uri) === 'aura' ? 'c' : Utils.basename(uri)
    })
  );
  return Object.freeze({
    workspaceFolderUris: Object.freeze(folders.map(folder => URI.from(folder.uri))),
    packageDirectoryUris: Object.freeze(packageDirectoryUris),
    auraBundleUris: Object.freeze(auraBundleUris),
    auraNamespaceRootUris: Object.freeze(auraNamespaceRootUris),
    auraNamespaceRoots: Object.freeze(auraNamespaceRoots),
    workspaceType
  });
});

export const writeAuraProjectConfiguration = Effect.fn('aura:writeProjectConfiguration')(function* (
  extensionUri: URI,
  { auraNamespaceRootUris }: Effect.Success<ReturnType<typeof discoverAuraProjects>>
) {
  if (auraNamespaceRootUris.length === 0) return;
  const { fs, channel } = yield* auraProjectServices;
  const configure = Effect.gen(function* () {
    const typings = yield* fs.readFile(Utils.joinPath(extensionUri, 'dist/resources/typings/aura.d.ts'));
    const globals = yield* fs.readFile(Utils.joinPath(extensionUri, 'dist/resources/typings/auraGlobals.d.ts'));
    yield* Effect.forEach(auraNamespaceRootUris, root =>
      Effect.gen(function* () {
        const folder = workspace.getWorkspaceFolder(root);
        const declaration = yield* auraDeclarationUri(root);
        const oldTypings = yield* readOptional(declaration);
        if (Option.isNone(oldTypings) || oldTypings.value !== typings) yield* fs.safeWriteFile(declaration, typings);
        const globalDeclaration = Utils.joinPath(Utils.dirname(declaration), 'auraGlobals.d.ts');
        const configs = yield* Effect.forEach(['tsconfig.json', 'jsconfig.json'], name =>
          readOptional(Utils.joinPath(root, name)).pipe(Effect.map(content => ({ name, content })))
        );
        const existing = configs.find(config => Option.isSome(config.content));
        const relative = relativePath(root.path, globalDeclaration.path);
        if (isNotUndefined(existing) && Option.isSome(existing.content)) {
          yield* channel.appendToChannel(
            `Aura: existing configuration preserved: ${Utils.joinPath(root, existing.name).toString()}; contextual assistance is provided by the Aura TypeScript plugin without adding project-wide globals.`
          );
          return;
        }
        // Do not shadow an ancestor's compiler options, files or excludes with a generated project.
        const ancestors = root.path
          .split('/')
          .map((_, index, parts) => root.with({ path: parts.slice(0, index + 1).join('/') }))
          .filter(uri => isNotUndefined(folder) && uri.path.length >= folder.uri.path.length && uri.path !== root.path);
        const ancestorConfigs = yield* Effect.forEach(ancestors, ancestor =>
          Effect.forEach(['tsconfig.json', 'jsconfig.json'], name => readOptional(Utils.joinPath(ancestor, name)))
        );
        if (ancestorConfigs.flat().some(Option.isSome)) {
          yield* channel.appendToChannel(
            `Aura: existing ancestor configuration preserved for ${root.toString()}; include ${declaration.toString()} in the Aura TypeScript project to enable global declarations.`
          );
          return;
        }
        const generated = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
          compilerOptions: { allowJs: true, checkJs: true, noImplicitAny: false, noEmit: true },
          include: ['**/*.js', relative]
        });
        const oldGlobals = yield* readOptional(globalDeclaration);
        if (Option.isNone(oldGlobals) || oldGlobals.value !== globals)
          yield* fs.safeWriteFile(globalDeclaration, globals);
        yield* fs.safeWriteFile(Utils.joinPath(root, 'jsconfig.json'), `${generated}\n`);
      })
    );
  });
  yield* configure.pipe(
    Effect.tapError(error => channel.appendToChannel(`Aura JavaScript project setup failed: ${String(error)}`))
  );
});

export const setupAuraProjects = Effect.fn('aura:setupProjects')(function* (extensionUri: URI) {
  const discovered = yield* discoverAuraProjects();
  yield* writeAuraProjectConfiguration(extensionUri, discovered);
  return discovered;
});
