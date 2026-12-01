/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { relativePath } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { RelativePattern, workspace } from 'vscode';
import { type URI, Utils } from 'vscode-uri';

const ProjectConfig = Schema.Struct({ packageDirectories: Schema.Struct({ path: Schema.String }).pipe(Schema.Array) });
const MissingFile = Schema.Struct({ code: Schema.Literal('FileNotFound') });

export const setupAuraProjects = Effect.fn('aura:setupProjects')(function* (extensionUri: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.services.FsService;
  const readOptional = (uri: URI) =>
    fs.readFile(uri).pipe(
      Effect.map(Option.some),
      Effect.catchTag('FsServiceError', error =>
        Schema.is(MissingFile)(error.cause) ? Effect.succeed(Option.none<string>()) : Effect.fail(error)
      )
    );
  const project = yield* api.services.ProjectService;
  const channel = yield* api.services.ChannelService;
  const folders = workspace.workspaceFolders ?? [];
  const packageSearchRootUris = yield* Effect.forEach(folders, folder =>
    readOptional(Utils.joinPath(folder.uri, 'sfdx-project.json')).pipe(
      Effect.flatMap(content =>
        Option.match(content, {
          onNone: () => Effect.succeed([folder.uri]),
          onSome: text =>
            Schema.decodeUnknown(Schema.parseJson(ProjectConfig))(text).pipe(
              Effect.map(config =>
                config.packageDirectories.map(directory => Utils.resolvePath(folder.uri, directory.path))
              )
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
  const markupFileUris = yield* Effect.forEach(packageSearchRootUris.flat(), folder =>
    fs.findFiles(new RelativePattern(folder, '**/{aura/*,components/*/*}/*.{cmp,app,intf,evt,design,auradoc,tokens}'))
  );
  const auraNamespaceRootUris = [
    ...new Map(
      markupFileUris.flat().map(uri => {
        const root = Utils.dirname(Utils.dirname(uri));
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
    isSalesforce,
    coreAll: coreMarkers.some(Option.isSome),
    hasRoots: auraNamespaceRootUris.length > 0
  }).pipe(
    Match.when({ isSalesforce: true }, () => 'SFDX' as const),
    Match.when({ coreAll: true }, () => 'CORE_ALL' as const),
    Match.when({ hasRoots: true }, () => 'CORE_PARTIAL' as const),
    Match.orElse(() => 'UNKNOWN' as const)
  );
  if (auraNamespaceRootUris.length === 0) return { auraNamespaceRootUris, workspaceType };
  const configure = Effect.gen(function* () {
    const stateFolder = yield* project.getStateFolder();
    const typings = yield* fs.readFile(Utils.joinPath(extensionUri, 'dist/resources/typings/aura.d.ts'));
    const globals = yield* fs.readFile(Utils.joinPath(extensionUri, 'dist/resources/typings/auraGlobals.d.ts'));
    yield* Effect.forEach(auraNamespaceRootUris, root =>
      Effect.gen(function* () {
        const folder = folders.find(
          candidate =>
            root.scheme === candidate.uri.scheme &&
            root.authority === candidate.uri.authority &&
            root.path.startsWith(`${candidate.uri.path}/`)
        );
        const declaration = Utils.joinPath(
          isNotUndefined(folder) && folder !== folders[0] ? Utils.joinPath(folder.uri, '.sfdx') : stateFolder,
          'typings/aura/aura.d.ts'
        );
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
        const generated = yield* Schema.encode(Schema.parseJson(Schema.Unknown))({
          compilerOptions: { allowJs: true, checkJs: true, noEmit: true },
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
  return { auraNamespaceRootUris, workspaceType };
});
