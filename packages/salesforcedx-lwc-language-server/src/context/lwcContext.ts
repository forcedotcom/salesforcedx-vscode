/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import {
  getExtension,
  Logger,
  type LspFileSystemAccessor,
  type LwcInitializationOptions,
  memoize,
  normalizePath,
  type NormalizedPath,
  pathStartsWith,
  relativePath,
  type WorkspaceType
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Arr from 'effect/Array';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import { isError, isObject, isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as path from 'node:path';
import { type Connection } from 'vscode-languageserver';
import { type TextDocument } from 'vscode-languageserver-textdocument';
import { nls } from '../messages';
import { findFilesInPackageDirectories } from '../packageDirectories';
import { jsconfigCore } from '../resources/core/jsconfigCore';
import { settingsCore } from '../resources/core/settingsCore';
import { jsconfigSfdx } from '../resources/sfdx/jsconfigSfdx';
import { baseTsConfigJson, getModuleTsConfig } from '../resources/sfdx/tsconfig';

const AURA_EXTENSIONS = new Set(['.cmp', '.app', '.design', '.evt', '.intf', '.auradoc', '.tokens']);
const IGNORED_STANDARD_WORKSPACE_DIRS = new Set(['node_modules', 'bin', 'target', 'jest-modules', 'repository', 'git']);

const namespaceDirs = (namespace: 'lwc' | 'aura', ignoredDirs?: ReadonlySet<string>) => (files: NormalizedPath[]) =>
  Arr.dedupe(
    files.flatMap(file => {
      const segments = normalizePath(file).split('/');
      const i = segments.lastIndexOf(namespace);
      if (i === -1) return [];
      const rootSegments = segments.slice(0, i + 1);
      return ignoredDirs && rootSegments.some(segment => ignoredDirs.has(segment))
        ? []
        : [normalizePath(rootSegments.join('/'))];
    })
  );

type WorkspaceContextFileSystem = Pick<
  LspFileSystemAccessor,
  | 'setConnection'
  | 'uriToNormalizedPath'
  | 'getFileContent'
  | 'getFileStat'
  | 'getDirectoryListing'
  | 'findFilesWithGlobAsync'
  | 'fileExists'
  | 'updateFileContent'
>;

const JSON_INDENT = 2;

/**
 * Compares two JSON-serializable values for deep structural equality using Effect Schema.
 *
 * Uses Schema.toEquivalence() which provides proper structural equality for:
 * - Nested objects (key order independent)
 * - Arrays (order dependent)
 * - All JSON primitives
 *
 * This is the idiomatic Effect way to compare complex data structures.
 */
const areJsonValuesEqual = (a: unknown, b: unknown): boolean => {
  // Fast path: reference equality
  if (a === b) return true;

  return Result.try(() => {
    // Decode both values through the schema to validate they're valid JSON
    // Then use the schema-derived equivalence to compare them
    const decodedA = Schema.decodeUnknownSync(Schema.Json)(a);
    const decodedB = Schema.decodeUnknownSync(Schema.Json)(b);

    return Schema.toEquivalence(Schema.Json)(decodedA, decodedB);
  }).pipe(Result.getOrElse(() => false));
};

class ProjectConfigError extends Schema.TaggedError<ProjectConfigError>()('ProjectConfigError', {
  message: Schema.String
}) {}

const getCoreSettings = (workspaceRoots: string[]): Record<string, unknown> =>
  // Merge template settings with provided settings
  ({
    ...settingsCore,
    // Update eslint settings
    'eslint.workingDirectories': workspaceRoots,
    'eslint.validate': ['javascript', 'typescript'],
    'eslint.options': {
      overrideConfigFile: path.join(workspaceRoots[0], '.eslintrc.json')
    },
    // Set perforce settings with default values
    'perforce.client': 'username-localhost-blt',
    'perforce.user': 'username',
    'perforce.port': 'ssl:host:port'
  });

const updateForceIgnoreFile = async (
  forceignorePath: string,
  addTsConfig: boolean,
  fileSystemAccessor: WorkspaceContextFileSystem
): Promise<void> => {
  const originalContent = await Effect.tryPromise(() => fileSystemAccessor.getFileContent(forceignorePath)).pipe(
    Effect.map(data => (data ? Buffer.from(data).toString('utf8') : '')),
    Effect.catchCause(() => Effect.succeed('')),
    Effect.runPromise
  );
  const patterns = ['**/jsconfig.json', '**/.eslintrc.json', ...(addTsConfig ? ['**/tsconfig.json', '**/*.ts'] : [])];
  // Append missing patterns without reformatting existing content, including blank lines.
  const forceignoreContent = patterns.reduce((content, pattern) => {
    if (content.includes(pattern)) return content;
    if (!content || content.endsWith('\n')) return content + pattern;
    return `${content}\n${pattern}`;
  }, originalContent);

  if (forceignoreContent === originalContent) {
    return;
  }

  await fileSystemAccessor.updateFileContent(forceignorePath, forceignoreContent);
};

const getCoreModulesDirs = async (
  workspaceType: WorkspaceType,
  workspaceRoots: NormalizedPath[],
  fileSystemAccessor: WorkspaceContextFileSystem
): Promise<NormalizedPath[]> => {
  // Normalize workspaceRoots at the start to ensure consistent path format
  // This ensures all path operations use normalized paths
  const normalizedWorkspaceRoots = workspaceRoots.map(normalizePath);
  switch (workspaceType) {
    case 'CORE_ALL': {
      // For CORE_ALL, return the modules directories for each project subdirectory
      const projects = await fileSystemAccessor.getDirectoryListing(normalizedWorkspaceRoots[0]);
      const candidates = projects
        .filter(p => p.type === 'directory')
        .map(p => normalizePath(path.join(normalizedWorkspaceRoots[0], p.name, 'modules')));

      const stats = await Promise.all(candidates.map(d => fileSystemAccessor.getFileStat(d)));
      return candidates.filter((_, i) => stats[i]?.type === 'directory');
    }
    case 'CORE_PARTIAL': {
      // For CORE_PARTIAL, return the modules directory for each workspace root
      const candidates = normalizedWorkspaceRoots.map(ws => normalizePath(path.join(ws, 'modules')));
      const stats = await Promise.all(candidates.map(d => fileSystemAccessor.getFileStat(d)));
      return candidates.filter((_, i) => stats[i]?.type === 'directory');
    }
    default:
      return [];
  }
};

/**
 * Discovers LWC and Aura namespace roots and configures the LWC workspace.
 */
export class LWCWorkspaceContext {
  public type!: WorkspaceType;
  public readonly workspaceRoots: NormalizedPath[];

  private findNamespaceRootsUsingTypeCache: () => Promise<{ lwc: string[]; aura: string[] }>;
  private _connection?: Connection;

  /** The LSP connection. Setting this also propagates to the fileSystemAccessor. */
  public get connection(): Connection | undefined {
    return this._connection;
  }
  public set connection(conn: Connection | undefined) {
    this._connection = conn;
    if (conn) {
      this.fileSystemAccessor.setConnection(conn);
    }
  }

  constructor(
    workspaceRoots: NormalizedPath[] | NormalizedPath,
    private readonly fileSystemAccessor: WorkspaceContextFileSystem,
    connection?: Connection,
    private readonly options?: Pick<LwcInitializationOptions, 'sfdxTypingsDir' | 'packageDirectoryUris'>
  ) {
    this.workspaceRoots = Arr.ensure(workspaceRoots);

    this.findNamespaceRootsUsingTypeCache = memoize(() => this.findNamespaceRootsUsingType());
    this.connection = connection;
  }

  public initialize(workspaceType: WorkspaceType): void {
    this.type = workspaceType;
    this.updateNamespaceRootTypeCache();
  }

  public async isAuraMarkup(document: TextDocument): Promise<boolean> {
    const extension = getExtension(document);
    const isAuraExtension = AURA_EXTENSIONS.has(extension);
    const languageIdMatches =
      document.languageId === 'html' || document.languageId === 'aura' || (isAuraExtension && !document.languageId);
    return languageIdMatches && isAuraExtension && (await this.isInsideAuraRoots(document));
  }

  private async isInsideAuraRoots(document: TextDocument): Promise<boolean> {
    const file = this.fileSystemAccessor.uriToNormalizedPath(document.uri);
    return (await this.findNamespaceRootsUsingTypeCache()).aura.some(root => pathStartsWith(file, `${root}/`));
  }

  public async isFileInsideModulesRoots(file: string): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const normalizedFile = normalizePath(file);
    const namespaceRoots = await this.findNamespaceRootsUsingTypeCache();
    return namespaceRoots.lwc.some(root => normalizedFile === root || pathStartsWith(normalizedFile, `${root}/`));
  }

  public clearNamespaceCache(): void {
    this.updateNamespaceRootTypeCache();

    // Immediately call the new memoized function to populate the cache.
    void this.findNamespaceRootsUsingTypeCache();
  }

  public updateNamespaceRootTypeCache(): void {
    this.findNamespaceRootsUsingTypeCache = memoize(() => this.findNamespaceRootsUsingType());
  }

  /**
   * @returns string list of all lwc and aura namespace roots
   */
  private async findNamespaceRootsUsingType(): Promise<{ lwc: string[]; aura: string[] }> {
    const roots: { lwc: string[]; aura: string[] } = {
      lwc: [],
      aura: []
    };
    switch (this.type) {
      case 'SFDX': {
        const packageDirectoryUris = this.options?.packageDirectoryUris;
        if (!packageDirectoryUris) return roots;
        const [lwcFiles, auraFiles] = await Promise.all([
          findFilesInPackageDirectories(this.fileSystemAccessor, packageDirectoryUris, '**/lwc/**'),
          findFilesInPackageDirectories(this.fileSystemAccessor, packageDirectoryUris, '**/aura/**')
        ]);
        return { lwc: namespaceDirs('lwc')(lwcFiles), aura: namespaceDirs('aura')(auraFiles) };
      }
      case 'CORE_ALL': {
        // optimization: discover LWC roots under project/modules/ via findFilesWithGlobAsync
        const workspaceRoot = normalizePath(this.workspaceRoots[0]);
        const pathsUnderLwc = await this.fileSystemAccessor.findFilesWithGlobAsync(
          '*/modules/**/lwc/**',
          workspaceRoot
        );
        roots.lwc.push(...namespaceDirs('lwc')(pathsUnderLwc));
        return roots;
      }
      case 'CORE_PARTIAL': {
        // optimization: discover LWC roots under modules/ via findFilesWithGlobAsync
        const pathsUnderModulesLwc = await Promise.all(
          this.workspaceRoots.map(ws =>
            this.fileSystemAccessor.findFilesWithGlobAsync('modules/**/lwc/**', normalizePath(ws))
          )
        );
        roots.lwc.push(...namespaceDirs('lwc')(pathsUnderModulesLwc.flat()));
        return roots;
      }
      case 'STANDARD':
      case 'STANDARD_LWC':
      case 'MONOREPO':
      case 'UNKNOWN': {
        const workspaceRoot = normalizePath(this.workspaceRoots[0]);
        const pathsUnderLwc = await this.fileSystemAccessor.findFilesWithGlobAsync('**/lwc/**', workspaceRoot);
        roots.lwc.push(...namespaceDirs('lwc', IGNORED_STANDARD_WORKSPACE_DIRS)(pathsUnderLwc));
        return roots;
      }
    }
    return roots;
  }

  public async isLWCTemplate(document: TextDocument): Promise<boolean> {
    const languageIdMatch = document.languageId === 'html';
    const extensionMatch = getExtension(document) === '.html';
    const isInsideModules = await this.isInsideModulesRoots(document);

    return languageIdMatch && extensionMatch && isInsideModules;
  }

  public async isInsideModulesRoots(document: TextDocument): Promise<boolean> {
    const file = this.fileSystemAccessor.uriToNormalizedPath(document.uri);
    return (
      (this.type === 'SFDX' || this.workspaceRoots.some(root => pathStartsWith(file, root))) &&
      (await this.isFileInsideModulesRoots(file))
    );
  }

  public async isLWCJavascript(document: TextDocument): Promise<boolean> {
    return document.languageId === 'javascript' && (await this.isInsideModulesRoots(document));
  }

  /**
   * Configures the project
   */
  public async configureProject(): Promise<void> {
    await this.writeSettings();
    await this.writeJsconfigJson();
    await this.writeTypings();
  }

  public async configureProjectForTs(): Promise<void> {
    try {
      if (!this.connection) {
        throw new Error('LSP connection not set. Cannot create files.');
      }
      // TODO: This should be moved into configureProject after dev preview
      await this.writeTsconfigJson();
    } catch (error) {
      Logger.error('configureProjectForTs: Error occurred:', error);
      throw error;
    }
  }

  private async writeTsconfigJson(): Promise<void> {
    if (this.type !== 'SFDX' || !this.options?.packageDirectoryUris) {
      return;
    }
    // Write tsconfig.sfdx.json first
    const baseTsConfigPath = path.join(this.workspaceRoots[0], '.sfdx', 'tsconfig.sfdx.json');

    try {
      const baseTsConfig = JSON.stringify(baseTsConfigJson, null, 4);
      await this.fileSystemAccessor.updateFileContent(baseTsConfigPath, baseTsConfig);
    } catch (error) {
      Logger.error('writeTsconfigJson: Error reading/writing base tsconfig:', error);
      throw error;
    }

    const forceignore = path.join(this.workspaceRoots[0], '.forceignore');
    // TODO: We should only be looking through modules that have TS files
    const { lwc: modulesDirs } = await this.findNamespaceRootsUsingTypeCache();

    // Write tsconfig.json in each module directory.
    for (const modulesDir of modulesDirs) {
      const tsConfigPath = path.join(modulesDir, 'tsconfig.json');

      // Check if tsconfig.json already exists to avoid overwriting user customizations
      if (!(await this.fileSystemAccessor.fileExists(tsConfigPath))) {
        const relativeWorkspaceRoot = relativePath(path.dirname(tsConfigPath), this.workspaceRoots[0]);
        const tsConfigContent = JSON.stringify(getModuleTsConfig(relativeWorkspaceRoot), null, 4);
        await this.fileSystemAccessor.updateFileContent(tsConfigPath, tsConfigContent);
      }
      await updateForceIgnoreFile(forceignore, true, this.fileSystemAccessor);
    }
  }

  private async writeSettings(): Promise<void> {
    return Match.value(this.type).pipe(
      Match.when('CORE_ALL', async () => {
        await this.updateCoreCodeWorkspace();
        await this.updateCoreSettings();
      }),
      // updateCoreSettings is performed by core's setupVSCode
      Match.when('CORE_PARTIAL', () => this.updateCoreSettings()),
      Match.whenOr('STANDARD', 'STANDARD_LWC', 'MONOREPO', 'MONOREPO_LWC', 'SFDX', 'UNKNOWN', () => undefined),
      Match.exhaustive
    );
  }

  private async updateCoreSettings(): Promise<void> {
    const settingsPath = path.join(this.workspaceRoots[0], '.vscode', 'settings.json');
    const settings = getCoreSettings(this.workspaceRoots);
    await this.fileSystemAccessor.updateFileContent(settingsPath, JSON.stringify(settings, null, 2));
  }

  private async updateCoreCodeWorkspace(): Promise<void> {
    const workspacePath = path.join(this.workspaceRoots[0], 'core.code-workspace');
    const workspace = getCodeWorkspace(this.workspaceRoots);
    await this.fileSystemAccessor.updateFileContent(workspacePath, JSON.stringify(workspace, null, 2));
  }

  private async writeJsconfigJson(): Promise<void> {
    return Match.value(this.type).pipe(
      Match.when('SFDX', () => this.writeSfdxJsconfig()),
      Match.whenOr('CORE_ALL', 'CORE_PARTIAL', () => this.writeCoreJsconfig()),
      // No jsconfig needed for other workspace types
      Match.whenOr('STANDARD', 'STANDARD_LWC', 'MONOREPO', 'MONOREPO_LWC', 'UNKNOWN', () => undefined),
      Match.exhaustive
    );
  }

  private async writeSfdxJsconfig(): Promise<void> {
    if (!this.options?.packageDirectoryUris) return;
    const { lwc: modulesDirs } = await this.findNamespaceRootsUsingTypeCache();

    await Effect.forEach(
      modulesDirs,
      modulesDir => {
        const fs = this.fileSystemAccessor;
        const workspaceRoot = this.workspaceRoots[0];
        return Effect.gen(function* () {
          const jsconfigPath = path.join(modulesDir, 'jsconfig.json');

          // Skip if tsconfig.json already exists
          const tsconfigPath = path.join(modulesDir, 'tsconfig.json');
          const tsconfigStat = yield* Effect.tryPromise(() => fs.getFileStat(tsconfigPath)).pipe(
            Effect.orElseSucceed(() => undefined)
          );
          if (tsconfigStat?.type === 'file' && tsconfigStat.exists) {
            return;
          }

          // If jsconfig already exists, read and update it
          const fileStat = yield* Effect.tryPromise(() => fs.getFileStat(jsconfigPath)).pipe(
            Effect.orElseSucceed(() => undefined)
          );

          if (fileStat?.type === 'file' && fileStat.exists) {
            const existingConfigContent = yield* Effect.tryPromise(() => fs.getFileContent(jsconfigPath));
            if (!existingConfigContent) {
              return yield* new ProjectConfigError({
                message: nls.localize('existing_config_content_not_found_message')
              });
            }
            const existingConfig = yield* Effect.try((): unknown => JSON.parse(existingConfigContent));
            if (!isObject(existingConfig)) {
              return yield* new ProjectConfigError({ message: nls.localize('invalid_existing_config_format_message') });
            }

            // Merge existing config with template config
            if (!workspaceRoot) {
              return yield* new ProjectConfigError({
                message: nls.localize(
                  'workspaceRoots_0_required_message',
                  workspaceRoot ?? 'undefined',
                  String(isUndefined(workspaceRoot))
                )
              });
            }
            const relativeWorkspaceRoot = relativePath(path.dirname(jsconfigPath), workspaceRoot) || '.';
            const typingsInclude = `${relativeWorkspaceRoot}/.sfdx/typings/lwc/**/*.d.ts`;

            const existingInclude = existingConfig.include;
            const existingCompilerOptions = existingConfig.compilerOptions;
            const templateCompilerOptions = jsconfigSfdx.compilerOptions;

            // Filter out any stale managed entries (typings globs) before re-adding the
            // freshly computed typingsInclude. This prevents leftover paths when the
            // package directory structure changes between activations.
            const userInclude = Array.isArray(existingInclude)
              ? existingInclude.filter((item): item is string => isString(item) && !item.includes('.sfdx/typings/lwc'))
              : [];

            const mergedConfig = {
              ...existingConfig,
              ...jsconfigSfdx,
              compilerOptions: {
                ...(isObject(existingCompilerOptions) ? existingCompilerOptions : {}),
                ...(isObject(templateCompilerOptions) ? templateCompilerOptions : {})
              },
              include: Arr.dedupe([...userInclude, ...jsconfigSfdx.include, typingsInclude])
            };

            // Only write if content has changed semantically
            if (areJsonValuesEqual(mergedConfig, existingConfig)) {
              return;
            }

            return yield* Effect.tryPromise(() =>
              fs.updateFileContent(jsconfigPath, JSON.stringify(mergedConfig, null, JSON_INDENT))
            );
          }
          // Create new jsconfig from template
          if (!workspaceRoot) {
            return yield* new ProjectConfigError({
              message: nls.localize(
                'workspaceRoots_0_required_message',
                workspaceRoot ?? 'undefined',
                String(isUndefined(workspaceRoot))
              )
            });
          }
          const fromPath = path.dirname(jsconfigPath);
          if (!fromPath) {
            return yield* new ProjectConfigError({
              message: nls.localize('invalid_paths_message', fromPath, workspaceRoot)
            });
          }
          const relativeRoot = relativePath(fromPath, workspaceRoot) || '.';
          const config = {
            ...jsconfigSfdx,
            include: [...jsconfigSfdx.include, `${relativeRoot}/.sfdx/typings/lwc/**/*.d.ts`]
          };
          yield* Effect.tryPromise(() => fs.updateFileContent(jsconfigPath, JSON.stringify(config, null, JSON_INDENT)));
        }).pipe(
          Effect.tapError(error =>
            Console.error(`writeSfdxJsconfig: Error reading/writing jsconfig: ${getMessageFromError(error)}`).pipe(
              Effect.andThen(isError(error) ? Console.error(`Stack: ${error.stack}`) : Effect.void)
            )
          )
        );
      },
      { discard: true }
    ).pipe(Effect.runPromise);

    // Update forceignore
    const forceignorePath = path.join(this.workspaceRoots[0], '.forceignore');
    await updateForceIgnoreFile(forceignorePath, false, this.fileSystemAccessor);
  }

  private async writeCoreJsconfig(): Promise<void> {
    const modulesDirs = await getCoreModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor);

    return Effect.forEach(
      modulesDirs,
      modulesDir => {
        const jsconfigPath = path.join(modulesDir, 'jsconfig.json');

        // Skip if tsconfig.json already exists
        const tsconfigPath = path.join(modulesDir, 'tsconfig.json');
        return Effect.tryPromise({
          try: () => this.fileSystemAccessor.getFileStat(tsconfigPath),
          catch: error => new ProjectConfigError({ message: getMessageFromError(error) })
        }).pipe(
          Effect.flatMap(fileStat => {
            if (fileStat?.type === 'file' && fileStat.exists) return Effect.void;
            return Effect.tryPromise({
              try: async () => {
                const coreDir =
                  this.type === 'CORE_ALL' ? this.workspaceRoots[0] : path.dirname(this.workspaceRoots[0]);
                const relativeCoreRoot = relativePath(modulesDir, coreDir);
                const typingsInclude = `${relativeCoreRoot}/.vscode/typings/lwc/**/*.d.ts`;
                const config = {
                  ...jsconfigCore,
                  include: [...jsconfigCore.include, typingsInclude]
                };

                const existingConfigContent = await this.fileSystemAccessor.getFileContent(jsconfigPath);
                if (existingConfigContent) {
                  const existingConfig = Result.try((): unknown => JSON.parse(existingConfigContent));
                  if (Result.isSuccess(existingConfig) && areJsonValuesEqual(config, existingConfig.success)) {
                    return;
                  }
                }

                const jsconfigContent = JSON.stringify(config, null, JSON_INDENT);
                await this.fileSystemAccessor.updateFileContent(jsconfigPath, jsconfigContent);
              },
              catch: error => new ProjectConfigError({ message: getMessageFromError(error) })
            }).pipe(
              Effect.tapError(error => Console.error('writeCoreJsconfig: Error reading/writing jsconfig:', error))
            );
          })
        );
      },
      { discard: true }
    ).pipe(Effect.runPromise);
  }

  private async writeTypings(): Promise<void> {
    const typingsDir = getTypingsDir(this.type, this.workspaceRoots);
    const sfdxTypingsDir = this.options?.sfdxTypingsDir;
    if (!typingsDir || !sfdxTypingsDir) {
      return;
    }
    const base = sfdxTypingsDir.replace(/\/$/, '');
    return Effect.forEach(
      ['lds.d.ts', 'messageservice.d.ts', 'apex.d.ts', 'engine.d.ts', 'schema.d.ts'],
      name =>
        Effect.tryPromise(async () => {
          const sourceUri = `${base}/${name}`;
          const destPath = path.join(typingsDir, name);
          const content = await this.fileSystemAccessor.getFileContent(sourceUri);
          if (content) {
            await this.fileSystemAccessor.updateFileContent(destPath, content);
          }
        }).pipe(Effect.orElseSucceed(() => undefined)),
      { discard: true }
    ).pipe(Effect.runPromise);
  }
}

const getTypingsDir = (type: WorkspaceType, workspaceRoots: string[]): string | undefined => {
  switch (type) {
    case 'SFDX':
      return path.join(workspaceRoots[0], '.sfdx', 'typings', 'lwc');
    case 'CORE_PARTIAL':
      return path.join(workspaceRoots[0], '..', '.vscode', 'typings', 'lwc');
    case 'CORE_ALL':
      return path.join(workspaceRoots[0], '.vscode', 'typings', 'lwc');
  }
};
const getCodeWorkspace = (workspaceRoots: string[]): Record<string, unknown> => ({
  folders: workspaceRoots.map(root => ({ path: root })),
  settings: {
    'eslint.workingDirectories': workspaceRoots,
    'eslint.validate': ['javascript', 'typescript'],
    'eslint.options': {
      overrideConfigFile: path.join(workspaceRoots[0], '.eslintrc.json')
    }
  }
});
