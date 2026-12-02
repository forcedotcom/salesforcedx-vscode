/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Hash from 'effect/Hash';
import * as HashSet from 'effect/HashSet';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import type ts from 'typescript/lib/tsserverlibrary.js';
import { AuraPluginConfiguration, canonicalTypeScriptFileName } from './configuration.js';
import { createAuraVirtualFile, normalize, virtualFileMarker, type AuraVirtualFile } from './createAuraVirtualFile.js';

const decodeConfig = Schema.decodeUnknownOption(AuraPluginConfiguration);

export const attachAuraVirtualFiles = Effect.fn('Aura.attachAuraVirtualFiles')(function* (
  typescript: typeof ts,
  info: ts.server.PluginCreateInfo
) {
  const host = info.languageServiceHost;
  const project = info.project;
  const service = info.languageService;
  const original = {
    getScriptFileNames: host.getScriptFileNames.bind(host),
    getScriptSnapshot: host.getScriptSnapshot.bind(host),
    getScriptVersion: host.getScriptVersion.bind(host),
    getScriptKind: host.getScriptKind?.bind(host),
    getProjectVersion: host.getProjectVersion?.bind(host),
    fileExists: host.fileExists.bind(host),
    readFile: host.readFile.bind(host),
    resolveModuleNameLiterals: host.resolveModuleNameLiterals?.bind(host)
  };
  const fileNames = project.getFileNames.bind(project);
  const descriptors = Object.getOwnPropertyDescriptors(host);
  const fileNamesDescriptor = Object.getOwnPropertyDescriptor(project, 'getFileNames');
  const config = yield* Ref.make(decodeConfig(info.config));
  const includeVirtualFiles = yield* Ref.make(true);
  const canonicalFileName = (file: string) =>
    project.projectService.serverMode === typescript.LanguageServiceMode.PartialSemantic
      ? canonicalTypeScriptFileName(file)
      : file;
  const fallbackSnapshot = (file: string) => {
    // Project.fileExists can report an empty, closed ScriptInfo created by a failed
    // native read. Only the real server filesystem or an open buffer takes priority.
    if (
      !includeVirtualFiles.pipe(Ref.get, Effect.runSync) ||
      info.serverHost.fileExists(file) ||
      project.projectService.getScriptInfo(file)?.isScriptOpen() === true
    )
      return undefined;
    const settings = config.pipe(Ref.get, Effect.runSync);
    if (Option.isNone(settings) || !settings.value.enable) return undefined;
    const name = canonicalFileName(file);
    const eligible =
      name === settings.value.declarationsPath ||
      (settings.value.roots.some(root => name.startsWith(`${normalize(root)}/`)) &&
        /\/[^/]+\/[^/]+Helper\.js$/.test(name));
    return eligible ? settings.value.auraFileSnapshots?.find(entry => entry.fileName === name) : undefined;
  };
  const readSnapshot = (file: string) => {
    const fallback = fallbackSnapshot(file);
    return isUndefined(fallback)
      ? original.getScriptSnapshot(file)
      : typescript.ScriptSnapshot.fromString(fallback.text);
  };
  const sourceVersion = (file: string) => fallbackSnapshot(file)?.version ?? original.getScriptVersion(file);
  const virtualFiles = yield* Ref.make<readonly AuraVirtualFile[]>([]);
  const knownVirtualFileNames = yield* Ref.make(HashSet.empty<string>());
  const revision = yield* Ref.make(0);
  const projectId = String(Hash.string(project.getProjectName()) >>> 0);
  const markDirty = () => project.getRootScriptInfos()[0]?.markContainingProjectsAsDirty();
  const register = (virtualFile: AuraVirtualFile) => {
    const scriptInfo = project.projectService.getOrCreateScriptInfoForNormalizedPath(
      typescript.server.toNormalizedPath(virtualFile.fileName),
      false,
      undefined,
      virtualFile.fileName.endsWith('.d.ts') ? typescript.ScriptKind.TS : typescript.ScriptKind.JS,
      // Mixed-content ScriptInfos are excluded from tsserver compile-on-save.
      true,
      { fileExists: name => name === virtualFile.fileName || original.fileExists(name) }
    );
    scriptInfo?.editContent(0, scriptInfo.getSnapshot().getLength(), virtualFile.text);
    scriptInfo?.attachToProject(project);
  };
  const detach = (virtualFile: AuraVirtualFile) =>
    project.projectService.getScriptInfo(virtualFile.fileName)?.detachFromProject(project);
  const sync = Effect.fn('Aura.syncVirtualFiles')(function* () {
    const previous = yield* Ref.get(virtualFiles);
    const decoded = yield* Ref.get(config);
    const next = Option.match(decoded, {
      onNone: () => [],
      onSome: settings => {
        if (
          !settings.enable ||
          settings.activationMode === 'off' ||
          (settings.activationMode === 'configured' &&
            project.projectKind !== typescript.server.ProjectKind.Configured) ||
          (!info.serverHost.fileExists(settings.declarationsPath) &&
            isUndefined(fallbackSnapshot(settings.declarationsPath)))
        )
          return [];
        const eligible = (file: string) =>
          settings.roots.some(root => normalize(canonicalFileName(file)).startsWith(`${normalize(root)}/`)) &&
          /\/[^/]+\/[^/]+(?:Controller|Helper|Renderer)\.js$/.test(normalize(file));
        const roots = original.getScriptFileNames().filter(eligible);
        if (roots.length === 0) return [];
        const sources = [
          ...new Set(roots.flatMap(file => [file, file.replace(/(?:Controller|Renderer)\.js$/, 'Helper.js')]))
        ];
        const suppliedDeclaration = fallbackSnapshot(settings.declarationsPath);
        const declarationFile: AuraVirtualFile | undefined = isUndefined(suppliedDeclaration)
          ? undefined
          : {
              // PartialSemantic sets noResolve: this declaration must be an explicit,
              // registered companion root, not a replacement for the original module.
              fileName: `${settings.declarationsPath}${virtualFileMarker}${projectId}.d.ts`,
              sourceFileName: settings.declarationsPath,
              sourceText: suppliedDeclaration.text,
              text: suppliedDeclaration.text,
              version: suppliedDeclaration.version,
              sourceStart: 0,
              sourceEnd: suppliedDeclaration.text.length,
              generatedStart: 0,
              helperMemberNameSpans: [],
              frameworkParameterNameSpans: []
            };
        const entries = sources.flatMap(file => {
          if (
            !info.serverHost.fileExists(file) &&
            project.projectService.getScriptInfo(file)?.isScriptOpen() !== true &&
            isUndefined(fallbackSnapshot(file))
          )
            return [];
          const snapshot = readSnapshot(file);
          if (isUndefined(snapshot)) return [];
          const text = snapshot.getText(0, snapshot.getLength());
          const version = `${sourceVersion(file)}:${settings.declarationsPath}:${sourceVersion(settings.declarationsPath)}`;
          const cached = previous.find(
            entry => entry.sourceFileName === file && entry.sourceText === text && entry.version === version
          );
          return (
            !isUndefined(cached)
              ? [cached]
              : Option.toArray(
                  createAuraVirtualFile(typescript, declarationFile?.fileName ?? settings.declarationsPath, projectId)(
                    canonicalFileName(file),
                    text,
                    version
                  ).pipe(Option.map(entry => ({ ...entry, sourceFileName: file })))
                )
          ).filter(entry => !info.serverHost.fileExists(entry.fileName));
        });
        return isUndefined(declarationFile) ? entries : [...entries, declarationFile];
      }
    });
    yield* Ref.update(knownVirtualFileNames, names => names.pipe(HashSet.union(next.map(entry => entry.fileName))));
    // tsserver can collect detached generated ScriptInfos after a close/reopen.
    // The language-service cache is not proof that registration still exists.
    next
      .filter(
        entry =>
          project.projectService.getScriptInfo(entry.fileName)?.isAttached(project) !== true ||
          !previous.some(candidate => candidate.fileName === entry.fileName && candidate.text === entry.text)
      )
      .forEach(register);
    if (
      next.length === previous.length &&
      next.every(
        (entry, index) =>
          entry.text === previous[index]?.text &&
          entry.version === previous[index]?.version &&
          entry.fileName === previous[index]?.fileName
      )
    )
      return previous;
    previous.filter(entry => !next.some(candidate => candidate.fileName === entry.fileName)).forEach(detach);
    yield* Ref.set(virtualFiles, next);
    yield* Ref.update(revision, value => value + 1);
    markDirty();
    return next;
  });
  const current = () => virtualFiles.pipe(Ref.get, Effect.runSync);
  const find = (file: string) => current().find(entry => entry.fileName === file);
  const owns = (file: string) => knownVirtualFileNames.pipe(Ref.get, Effect.runSync, HashSet.has(file));
  host.getScriptFileNames = () => [
    ...original.getScriptFileNames(),
    ...(includeVirtualFiles.pipe(Ref.get, Effect.runSync) ? Effect.runSync(sync()).map(entry => entry.fileName) : [])
  ];
  host.getScriptSnapshot = file => {
    const entry = find(file);
    if (!isUndefined(entry)) return typescript.ScriptSnapshot.fromString(entry.text);
    // Provided text feeds companions only. Original snapshots and all original-
    // program reads stay native, including diagnostics, code actions and emission.
    return owns(file) ? undefined : original.getScriptSnapshot(file);
  };
  host.getScriptVersion = file => {
    const entry = find(file);
    if (!isUndefined(entry)) return `${entry.version}:${revision.pipe(Ref.get, Effect.runSync)}`;
    return owns(file) ? `removed:${revision.pipe(Ref.get, Effect.runSync)}` : original.getScriptVersion(file);
  };
  host.getScriptKind = file =>
    owns(file)
      ? file.endsWith('.d.ts')
        ? typescript.ScriptKind.TS
        : typescript.ScriptKind.JS
      : (original.getScriptKind?.(file) ?? typescript.ScriptKind.Unknown);
  host.getProjectVersion = () => {
    Effect.runSync(sync());
    return `${original.getProjectVersion?.() ?? ''}:aura:${revision.pipe(Ref.get, Effect.runSync)}:${includeVirtualFiles.pipe(Ref.get, Effect.runSync)}`;
  };
  host.fileExists = file => (owns(file) ? Boolean(find(file)) : original.fileExists(file));
  host.readFile = file => (owns(file) ? find(file)?.text : original.readFile(file));
  host.resolveModuleNameLiterals = (literals, containingFile, redirectedReference, options, source, reusedNames) =>
    owns(containingFile)
      ? literals.map(literal => {
          const target = find(literal.text) ?? find(`${literal.text}.d.ts`);
          if (!isUndefined(target))
            return {
              resolvedModule: {
                resolvedFileName: target.fileName,
                extension: target.fileName.endsWith('.d.ts') ? typescript.Extension.Dts : typescript.Extension.Js
              }
            };
          return typescript.resolveModuleName(
            literal.text,
            containingFile,
            options,
            host,
            undefined,
            redirectedReference
          );
        })
      : (original.resolveModuleNameLiterals?.(
          literals,
          containingFile,
          redirectedReference,
          options,
          source,
          reusedNames
        ) ??
        literals.map(literal =>
          typescript.resolveModuleName(literal.text, containingFile, options, host, undefined, redirectedReference)
        ));
  project.getFileNames = (...args) => fileNames(...args).filter(file => !owns(file));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      current().forEach(detach);
      Object.keys(original).forEach(key => {
        const descriptor = descriptors[key];
        if (!isUndefined(descriptor)) Object.defineProperty(host, key, descriptor);
        else Reflect.deleteProperty(host, key);
      });
      if (!isUndefined(fileNamesDescriptor)) Object.defineProperty(project, 'getFileNames', fileNamesDescriptor);
      else Reflect.deleteProperty(project, 'getFileNames');
    })
  );
  markDirty();
  return {
    service,
    current,
    fallbackSourceText: (file: string) => fallbackSnapshot(file)?.text,
    sync,
    excludeVirtualFiles: sync().pipe(
      Effect.flatMap(entries => {
        if (entries.length === 0) return Effect.void;
        return Effect.acquireRelease(
          Ref.getAndSet(includeVirtualFiles, false).pipe(Effect.tap(() => Effect.sync(markDirty))),
          previous => Ref.set(includeVirtualFiles, previous).pipe(Effect.tap(() => Effect.sync(markDirty)))
        ).pipe(Effect.asVoid);
      })
    ),
    configure: (value: unknown) => Ref.set(config, decodeConfig(value)).pipe(Effect.tap(() => Effect.sync(markDirty))),
    version: () => String(revision.pipe(Ref.get, Effect.runSync))
  };
});

export type AuraVirtualFiles = Effect.Effect.Success<ReturnType<typeof attachAuraVirtualFiles>>;
