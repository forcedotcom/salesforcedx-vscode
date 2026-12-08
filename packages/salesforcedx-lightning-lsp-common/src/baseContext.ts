/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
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
import { nls } from './messages';
import { type LspFileSystemAccessor } from './providers/lspFileSystemAccessor';
import { jsconfigCore } from './resources/core/jsconfig-core';
import { settingsCore } from './resources/core/settings-core';
import { jsconfigSfdx } from './resources/sfdx/jsconfig-sfdx';
import { type WorkspaceType, getSfdxProjectFile } from './shared';
import * as utils from './utils';
import { type NormalizedPath } from './utils';

export const AURA_EXTENSIONS: string[] = ['.cmp', '.app', '.design', '.evt', '.intf', '.auradoc', '.tokens'];

type SfdxPackageDirectoryConfig = {
  path: string;
};

type SfdxProjectConfig = {
  packageDirectories: SfdxPackageDirectoryConfig[];
  sfdxPackageDirsPattern: string;
};

export type Indexer = {
  configureAndIndex: () => Promise<void>;
  resetIndex: () => void;
};

const isSfdxPackageDirectoryConfig = (value: unknown): value is SfdxPackageDirectoryConfig => {
  if (!isObject(value)) return false;
  return 'path' in value && isString(value.path);
};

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
 * @internal Exported for testing only
 */
export const areJsonValuesEqual = (a: unknown, b: unknown): boolean => {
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

/** Default config when sfdx-project.json is missing or unreadable (e.g. workspace/readFile not yet handled by client). */
const DEFAULT_SFDX_PROJECT_CONFIG: SfdxProjectConfig = {
  packageDirectories: [],
  sfdxPackageDirsPattern: ''
};

class ProjectConfigError extends Schema.TaggedError<ProjectConfigError>()('ProjectConfigError', {
  message: Schema.String
}) {}

const readSfdxProjectConfig = async (
  root: string,
  fileSystemAccessor: LspFileSystemAccessor
): Promise<SfdxProjectConfig> => {
  const configPath = getSfdxProjectFile(root);
  const configText = await fileSystemAccessor.getFileContent(configPath);

  if (!configText) {
    return DEFAULT_SFDX_PROJECT_CONFIG;
  }

  return Effect.try({ try: (): unknown => JSON.parse(configText), catch: getMessageFromError }).pipe(
    Effect.filterOrFail(isObject, () => nls.localize('invalid_config_format_message')),
    Effect.map(config => {
      const packageDirectories = Array.isArray(config.packageDirectories)
        ? config.packageDirectories.filter(isSfdxPackageDirectoryConfig)
        : [];
      const sfdxPackageDirsPattern = packageDirectories.map((pkg: SfdxPackageDirectoryConfig) => pkg.path).join(',');
      return {
        ...config,
        packageDirectories,
        sfdxPackageDirsPattern: `{${sfdxPackageDirsPattern}}`
      };
    }),
    Effect.mapError(
      message =>
        new ProjectConfigError({
          message: nls.localize('sfdx_project_file_invalid_message', configPath, message)
        })
    ),
    Effect.runPromise
  );
};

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

export const updateForceIgnoreFile = async (
  forceignorePath: string,
  addTsConfig: boolean,
  fileSystemAccessor: LspFileSystemAccessor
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

export const getModulesDirs = async (
  workspaceType: WorkspaceType,
  workspaceRoots: string[],
  fileSystemAccessor: LspFileSystemAccessor,
  getSfdxProjectConfig: () => Promise<SfdxProjectConfig>
): Promise<NormalizedPath[]> => {
  // Normalize workspaceRoots at the start to ensure consistent path format
  // This ensures all path operations use normalized paths
  const normalizedWorkspaceRoots = workspaceRoots.map(root => utils.normalizePath(root));
  switch (workspaceType) {
    case 'SFDX': {
      const config = await getSfdxProjectConfig();
      const { packageDirectories } = config;
      return Effect.forEach(packageDirectories, pkg => {
        const pkgRoot = utils.normalizePath(path.join(normalizedWorkspaceRoots[0], pkg.path));

        // Discover lwc directories under the package root dynamically via glob rather than
        // hardcoding a specific layout (e.g. main/default/lwc).
        return Effect.tryPromise(() => fileSystemAccessor.findFilesWithGlobAsync('**/lwc/**', pkgRoot));
      }).pipe(
        // NormalizedPath uses forward slashes; extract the deepest .../lwc segment.
        Effect.map(results =>
          Arr.dedupe(
            results.flat().flatMap(filePath => {
              const dir = filePath.match(/^(.*\/lwc)\//)?.[1];
              return dir ? [dir] : [];
            })
          ).map(utils.normalizePath)
        ),
        Effect.runPromise
      );
    }
    case 'CORE_ALL': {
      // For CORE_ALL, return the modules directories for each project subdirectory
      const projects = await fileSystemAccessor.getDirectoryListing(normalizedWorkspaceRoots[0]);
      const candidates = projects
        .filter(p => p.type === 'directory')
        .map(p => utils.normalizePath(path.join(normalizedWorkspaceRoots[0], p.name, 'modules')));

      const stats = await Promise.all(candidates.map(d => fileSystemAccessor.getFileStat(d)));
      return candidates.filter((_, i) => stats[i]?.type === 'directory');
    }
    case 'CORE_PARTIAL': {
      // For CORE_PARTIAL, return the modules directory for each workspace root
      const candidates = normalizedWorkspaceRoots.map(ws => utils.normalizePath(path.join(ws, 'modules')));
      const stats = await Promise.all(candidates.map(d => fileSystemAccessor.getFileStat(d)));
      return candidates.filter((_, i) => stats[i]?.type === 'directory');
    }
    default:
      return [];
  }
};

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Preserve the exported interface for declaration merging.
export interface BaseWorkspaceContextOptions {
  /**
   * URI of the extension's typings resource directory (e.g.
   * `vscode.Uri.joinPath(context.extensionUri, 'resources', 'sfdx', 'typings').toString()`).
   * When set, writeTypings() reads lds.d.ts and messageservice.d.ts from this URI via LSP
   * and copies them into the workspace's .sfdx/typings/lwc/ directory.
   * Works in both desktop (file://) and web (vscode-extension://) VS Code.
   */
  sfdxTypingsDir?: string;
}

/**
 * Holds information and utility methods for a workspace
 */
export abstract class BaseWorkspaceContext {
  public type!: WorkspaceType;
  public workspaceRoots: NormalizedPath[];

  protected findNamespaceRootsUsingTypeCache: () => Promise<{ lwc: string[]; aura: string[] }>;
  public initSfdxProjectConfigCache: () => Promise<SfdxProjectConfig>;
  public fileSystemAccessor: LspFileSystemAccessor;
  private readonly sfdxTypingsDir?: string;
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
    fileSystemAccessor: LspFileSystemAccessor,
    connection?: Connection,
    options?: BaseWorkspaceContextOptions
  ) {
    // Normalize workspaceRoots to ensure consistent path format (especially Windows drive letter casing)
    this.workspaceRoots = Arr.ensure(workspaceRoots);

    this.findNamespaceRootsUsingTypeCache = utils.memoize(() => this.findNamespaceRootsUsingType());
    this.initSfdxProjectConfigCache = utils.memoize(async () => this.initSfdxProject());
    this.fileSystemAccessor = fileSystemAccessor;
    this.connection = connection;
    this.sfdxTypingsDir = options?.sfdxTypingsDir;
  }

  /**
   * Initialize the workspace context asynchronously
   * If loading SFDX config fails (e.g. client workspace/readFile not yet handled), the error is caught
   * so the server does not crash; callers can retry initSfdxProjectConfigCache() later.
   */
  public initialize(workspaceType: WorkspaceType): void {
    this.type = workspaceType;
    if (this.type === 'SFDX') {
      void this.initSfdxProjectConfigCache().catch(() => {
        // Config load failed (e.g. workspace/readFile unhandled or file missing); continue without config
        Console.error('Failed to load SFDX project config, continuing without it').pipe(Effect.runSync);
      });
    }
  }

  public async isAuraMarkup(document: TextDocument): Promise<boolean> {
    const extension = utils.getExtension(document);
    const isAuraExtension = AURA_EXTENSIONS.includes(extension);
    const languageIdMatches =
      document.languageId === 'html' || document.languageId === 'aura' || (isAuraExtension && !document.languageId);
    return languageIdMatches && isAuraExtension && (await this.isInsideAuraRoots(document));
  }

  public async isInsideAuraRoots(document: TextDocument): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const file = utils.normalizePath(utils.toResolvedPath(document.uri));
    return this.workspaceRoots.some(ws => utils.pathStartsWith(file, ws)) && this.isFileInsideAuraRoots(file);
  }

  public async isFileInsideModulesRoots(file: string): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const normalizedFile = utils.normalizePath(file);
    const namespaceRoots = await this.findNamespaceRootsUsingTypeCache();
    return namespaceRoots.lwc.some(root => utils.pathStartsWith(normalizedFile, root));
  }

  public async isFileInsideAuraRoots(file: string): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const normalizedFile = utils.normalizePath(file);
    return (await this.findNamespaceRootsUsingTypeCache()).aura.some(root =>
      utils.pathStartsWith(normalizedFile, root)
    );
  }

  /**
   * @returns string list of all lwc and aura namespace roots
   */
  protected abstract findNamespaceRootsUsingType(): Promise<{ lwc: string[]; aura: string[] }>;

  /**
   * Configures the project
   */
  public async configureProject(): Promise<void> {
    await this.writeSettings();
    await this.writeJsconfigJson();
    await this.writeTypings();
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
    const modulesDirs = await getModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor, () =>
      this.initSfdxProjectConfigCache()
    );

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
            const relativeWorkspaceRoot = utils.relativePath(path.dirname(jsconfigPath), workspaceRoot) || '.';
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
          const relativeRoot = utils.relativePath(fromPath, workspaceRoot) || '.';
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
    const modulesDirs = await getModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor, () =>
      this.initSfdxProjectConfigCache()
    );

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
                const relativeCoreRoot = utils.relativePath(modulesDir, coreDir);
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
    if (!typingsDir || !this.sfdxTypingsDir) {
      return;
    }
    const base = this.sfdxTypingsDir.replace(/\/$/, '');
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

  private async initSfdxProject(): Promise<SfdxProjectConfig> {
    return readSfdxProjectConfig(this.workspaceRoots[0], this.fileSystemAccessor);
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
