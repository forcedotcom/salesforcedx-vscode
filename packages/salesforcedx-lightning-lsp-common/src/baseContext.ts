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

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Preserve the exported interface for declaration merging.
export interface Indexer {
  // eslint-disable-next-line functional/prefer-property-signatures -- Preserve the exported method signature for declaration merging.
  configureAndIndex(): Promise<void>;
  // eslint-disable-next-line functional/prefer-property-signatures -- Preserve the exported method signature for declaration merging.
  resetIndex(): void;
}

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

const readSfdxProjectConfig = async (
  root: string,
  fileSystemAccessor: LspFileSystemAccessor
): Promise<SfdxProjectConfig> => {
  const configPath = getSfdxProjectFile(root);
  const configText = await fileSystemAccessor.getFileContent(configPath);

  if (!configText) {
    return DEFAULT_SFDX_PROJECT_CONFIG;
  }

  // eslint-disable-next-line functional/no-try-statements -- The Promise API wraps parsing and validation errors with the config path.
  try {
    const config: unknown = JSON.parse(configText);
    if (!isObject(config)) {
      // eslint-disable-next-line functional/no-throw-statements -- The same error handler adds the config path to validation and parsing errors.
      throw new Error(nls.localize('invalid_config_format_message'));
    }
    const packageDirectories = Array.isArray(config.packageDirectories)
      ? config.packageDirectories.filter(isSfdxPackageDirectoryConfig)
      : [];
    const sfdxPackageDirsPattern = packageDirectories.map((pkg: SfdxPackageDirectoryConfig) => pkg.path).join(',');
    return {
      ...config,
      packageDirectories,
      sfdxPackageDirsPattern: `{${sfdxPackageDirsPattern}}`
    };
  } catch (e) {
    // JSON parsing errors are real problems - throw them
    const errorMessage = getMessageFromError(e);
    // eslint-disable-next-line functional/no-throw-statements -- Reject the Promise with the localized config error.
    throw new Error(nls.localize('sfdx_project_file_invalid_message', configPath, errorMessage));
  }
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
      const lwcDirs = new Set<string>();
      // eslint-disable-next-line functional/no-loop-statements -- Query package roots in order with one in-flight LSP request.
      for (const pkg of packageDirectories) {
        const pkgRoot = utils.normalizePath(path.join(normalizedWorkspaceRoots[0], pkg.path));

        // Discover lwc directories under the package root dynamically via glob rather than
        // hardcoding a specific layout (e.g. main/default/lwc).
        const found = await fileSystemAccessor.findFilesWithGlobAsync('**/lwc/**', pkgRoot);
        found?.forEach(filePath => {
          // NormalizedPath uses forward slashes; extract the deepest .../lwc segment
          const match = filePath.match(/^(.*\/lwc)\//);
          if (match?.[1]) {
            lwcDirs.add(match[1]);
          }
        });
      }
      return Array.from(lwcDirs).map(dir => utils.normalizePath(dir));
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
    const languageIdMatches = document.languageId === 'html' || (isAuraExtension && !document.languageId);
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
    switch (this.type) {
      case 'CORE_ALL':
        await this.updateCoreCodeWorkspace();
      case 'CORE_PARTIAL':
        // updateCoreSettings is performed by core's setupVSCode
        await this.updateCoreSettings();
        break;
      default:
        break;
    }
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
    switch (this.type) {
      case 'SFDX':
        await this.writeSfdxJsconfig();
        break;
      case 'CORE_ALL':
      case 'CORE_PARTIAL':
        await this.writeCoreJsconfig();
        break;
      default:
        // No jsconfig needed for other workspace types
        break;
    }
  }

  private async writeSfdxJsconfig(): Promise<void> {
    const modulesDirs = await getModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor, () =>
      this.initSfdxProjectConfigCache()
    );

    // eslint-disable-next-line functional/no-loop-statements -- Keep LSP writes sequential and stop after the first failed write.
    for (const modulesDir of modulesDirs) {
      const jsconfigPath = path.join(modulesDir, 'jsconfig.json');

      // Skip if tsconfig.json already exists
      const tsconfigPath = path.join(modulesDir, 'tsconfig.json');
      // eslint-disable-next-line functional/no-try-statements -- Continue with jsconfig when the LSP stat request fails.
      try {
        const fileStat = await this.fileSystemAccessor.getFileStat(tsconfigPath);
        if (fileStat?.type === 'file' && fileStat?.exists) {
          continue;
        }
      } catch {
        // tsconfig.json doesn't exist, continue with jsconfig creation
      }

      // eslint-disable-next-line functional/no-try-statements -- Log config read, parse, and write failures before rejecting the Promise.
      try {
        // eslint-disable-next-line functional/no-let -- Select the merged or generated config before the shared write.
        let jsconfigContent: string;

        // If jsconfig already exists, read and update it
        const fileStat = await Effect.tryPromise(() => this.fileSystemAccessor.getFileStat(jsconfigPath)).pipe(
          Effect.orElseSucceed(() => undefined),
          Effect.runPromise
        );

        if (fileStat?.type === 'file' && fileStat.exists) {
          const existingConfigContent = await this.fileSystemAccessor.getFileContent(jsconfigPath);
          if (!existingConfigContent) {
            // eslint-disable-next-line functional/no-throw-statements -- Log this read failure through the shared Promise error handler.
            throw new Error(nls.localize('existing_config_content_not_found_message'));
          }
          const existingConfig: unknown = JSON.parse(existingConfigContent);
          if (!isObject(existingConfig)) {
            // eslint-disable-next-line functional/no-throw-statements -- Log invalid config through the shared Promise error handler.
            throw new Error(nls.localize('invalid_existing_config_format_message'));
          }

          // Merge existing config with template config
          if (!this.workspaceRoots[0]) {
            // eslint-disable-next-line functional/no-throw-statements -- A missing workspace root prevents computing config paths; log and reject.
            throw new Error(
              nls.localize(
                'workspaceRoots_0_required_message',
                this.workspaceRoots?.[0] ?? 'undefined',
                String(isUndefined(this.workspaceRoots?.[0]))
              )
            );
          }
          const relativeWorkspaceRoot = utils.relativePath(path.dirname(jsconfigPath), this.workspaceRoots[0]) || '.';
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
            continue;
          }

          jsconfigContent = JSON.stringify(mergedConfig, null, JSON_INDENT);
        } else {
          // Create new jsconfig from template
          if (this.workspaceRoots?.length === 0 || !this.workspaceRoots[0]) {
            // eslint-disable-next-line functional/no-throw-statements -- A missing workspace root prevents computing config paths; log and reject.
            throw new Error(
              nls.localize(
                'workspaceRoots_0_required_message',
                this.workspaceRoots?.[0] ?? 'undefined',
                String(isUndefined(this.workspaceRoots?.[0]))
              )
            );
          }
          const fromPath = path.dirname(jsconfigPath);
          const toPath = this.workspaceRoots[0];
          if (!fromPath || !toPath) {
            // eslint-disable-next-line functional/no-throw-statements -- Invalid paths prevent generating the config; log and reject.
            throw new Error(nls.localize('invalid_paths_message', fromPath, toPath));
          }
          const relativeWorkspaceRoot = utils.relativePath(fromPath, toPath) || '.';
          const typingsInclude = `${relativeWorkspaceRoot}/.sfdx/typings/lwc/**/*.d.ts`;
          const config = {
            ...jsconfigSfdx,
            include: [...jsconfigSfdx.include, typingsInclude]
          };
          jsconfigContent = JSON.stringify(config, null, JSON_INDENT);
        }

        await this.fileSystemAccessor.updateFileContent(jsconfigPath, jsconfigContent);
      } catch (error) {
        Console.error(`writeSfdxJsconfig: Error reading/writing jsconfig: ${getMessageFromError(error)}`).pipe(
          Effect.runSync
        );
        if (isError(error)) {
          Console.error(`Stack: ${error.stack}`).pipe(Effect.runSync);
        }
        // eslint-disable-next-line functional/no-throw-statements -- Preserve the original rejection after logging it.
        throw error;
      }
    }

    // Update forceignore
    const forceignorePath = path.join(this.workspaceRoots[0], '.forceignore');
    await updateForceIgnoreFile(forceignorePath, false, this.fileSystemAccessor);
  }

  private async writeCoreJsconfig(): Promise<void> {
    const modulesDirs = await getModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor, () =>
      this.initSfdxProjectConfigCache()
    );

    // eslint-disable-next-line functional/no-loop-statements -- Keep LSP writes sequential and stop after the first failed write.
    for (const modulesDir of modulesDirs) {
      const jsconfigPath = path.join(modulesDir, 'jsconfig.json');

      // Skip if tsconfig.json already exists
      const tsconfigPath = path.join(modulesDir, 'tsconfig.json');
      const fileStat = await this.fileSystemAccessor.getFileStat(tsconfigPath);
      if (fileStat?.type === 'file' && fileStat?.exists) {
        // Skip writing jsconfig when tsconfig.json already exists (as per test expectation)
      } else {
        // eslint-disable-next-line functional/no-try-statements -- Log config read or write errors before rejecting the Promise.
        try {
          const coreDir = this.type === 'CORE_ALL' ? this.workspaceRoots[0] : path.dirname(this.workspaceRoots[0]);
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
              continue;
            }
          }

          const jsconfigContent = JSON.stringify(config, null, JSON_INDENT);
          await this.fileSystemAccessor.updateFileContent(jsconfigPath, jsconfigContent);
        } catch (error) {
          Console.error('writeCoreJsconfig: Error reading/writing jsconfig:', error).pipe(Effect.runSync);
          // eslint-disable-next-line functional/no-throw-statements -- Preserve the original rejection after logging it.
          throw error;
        }
      }
    }
  }

  private async writeTypings(): Promise<void> {
    const typingsDir = getTypingsDir(this.type, this.workspaceRoots);
    if (!typingsDir || !this.sfdxTypingsDir) {
      return;
    }
    const base = this.sfdxTypingsDir.replace(/\/$/, '');
    // eslint-disable-next-line functional/no-loop-statements -- Copy typings in order with one in-flight LSP request.
    for (const name of ['lds.d.ts', 'messageservice.d.ts', 'apex.d.ts', 'engine.d.ts', 'schema.d.ts']) {
      // eslint-disable-next-line functional/no-try-statements -- A failed copy must not prevent the remaining typings from being copied.
      try {
        const sourceUri = `${base}/${name}`;
        const destPath = path.join(typingsDir, name);
        const content = await this.fileSystemAccessor.getFileContent(sourceUri);
        if (content) {
          await this.fileSystemAccessor.updateFileContent(destPath, content);
        }
      } catch {
        // ignore
      }
    }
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
