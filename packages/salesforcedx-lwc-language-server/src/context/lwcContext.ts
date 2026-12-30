/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import {
  getExtension,
  getSfdxProjectFile,
  Logger,
  type LspFileSystemAccessor,
  memoize,
  normalizePath,
  type NormalizedPath,
  pathStartsWith,
  relativePath,
  toResolvedPath,
  type WorkspaceType
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Arr from 'effect/Array';
import { UnknownError } from 'effect/Cause';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isError, isObject, isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as ejs from 'ejs';
import * as path from 'node:path';
import { type Connection } from 'vscode-languageserver';
import { type TextDocument } from 'vscode-languageserver-textdocument';
import { nls } from '../messages';
import { jsconfigCore } from '../resources/core/jsconfigCore';
import { settingsCore } from '../resources/core/settingsCore';
import { jsconfigSfdx } from '../resources/sfdx/jsconfigSfdx';
import { baseTsConfigJson, tsConfigTemplateJson } from '../resources/sfdx/tsconfig';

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
  | 'getFileContent'
  | 'getFileStat'
  | 'getDirectoryListing'
  | 'findFilesWithGlobAsync'
  | 'findFilesWithGlob'
  | 'fileExists'
  | 'updateFileContent'
  | 'updateFileContentEffect'
>;

type SfdxPackageDirectoryConfig = {
  path: string;
};

type SfdxProjectConfig = {
  packageDirectories: SfdxPackageDirectoryConfig[];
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

/** Default config when sfdx-project.json is missing or unreadable (e.g. workspace/readFile not yet handled by client). */
const DEFAULT_SFDX_PROJECT_CONFIG: SfdxProjectConfig = {
  packageDirectories: []
};

class ProjectConfigError extends Schema.TaggedError<ProjectConfigError>()('ProjectConfigError', {
  message: Schema.String
}) {}

const readSfdxProjectConfig = async (
  root: string,
  fileSystemAccessor: WorkspaceContextFileSystem
): Promise<SfdxProjectConfig> => {
  const configPath = getSfdxProjectFile(root);
  const configText = await fileSystemAccessor.getFileContent(configPath);

  if (!configText) {
    return DEFAULT_SFDX_PROJECT_CONFIG;
  }

  return Effect.try({ try: (): unknown => JSON.parse(configText), catch: getMessageFromError }).pipe(
    Effect.filterOrFail(isObject, () => nls.localize('invalid_config_format_message')),
    Effect.map(config => ({
      packageDirectories: Array.isArray(config.packageDirectories)
        ? config.packageDirectories.filter(isSfdxPackageDirectoryConfig)
        : []
    })),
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

const updateForceIgnoreFile = Effect.fnUntraced(function* (
  forceignorePath: string,
  addTsConfig: boolean,
  fileSystemAccessor: WorkspaceContextFileSystem
) {
  const originalContent = yield* Effect.tryPromise(() => fileSystemAccessor.getFileContent(forceignorePath)).pipe(
    Effect.map(data => (data ? Buffer.from(data).toString('utf8') : '')),
    Effect.catchCause(() => Effect.succeed(''))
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

  yield* fileSystemAccessor.updateFileContentEffect(forceignorePath, forceignoreContent);
});

const getModulesDirs = async (
  workspaceType: WorkspaceType,
  workspaceRoots: NormalizedPath[],
  fileSystemAccessor: WorkspaceContextFileSystem,
  getSfdxProjectConfig: () => Promise<SfdxProjectConfig>
): Promise<NormalizedPath[]> => {
  // Normalize workspaceRoots at the start to ensure consistent path format
  // This ensures all path operations use normalized paths
  const normalizedWorkspaceRoots = workspaceRoots.map(normalizePath);
  switch (workspaceType) {
    case 'SFDX': {
      const config = await getSfdxProjectConfig();
      const { packageDirectories } = config;
      return Effect.forEach(packageDirectories, pkg => {
        const pkgRoot = normalizePath(path.join(normalizedWorkspaceRoots[0], pkg.path));

        // Discover lwc directories under the package root dynamically via glob rather than
        // hardcoding a specific layout (e.g. main/default/lwc).
        return fileSystemAccessor.findFilesWithGlob('**/lwc/**', pkgRoot);
      }).pipe(
        // NormalizedPath uses forward slashes; extract the deepest .../lwc segment.
        Effect.map(results =>
          Arr.dedupe(
            results.flat().flatMap(filePath => {
              const dir = filePath.match(/^(.*\/lwc)\//)?.[1];
              return dir ? [dir] : [];
            })
          ).map(normalizePath)
        ),
        Effect.runPromise
      );
    }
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

type LWCWorkspaceContextOptions = {
  /**
   * URI of the extension's typings resource directory (e.g.
   * `vscode.Uri.joinPath(context.extensionUri, 'resources', 'sfdx', 'typings').toString()`).
   * When set, writeTypings() reads the bundled declarations from this URI via LSP
   * and copies them into the workspace's .sfdx/typings/lwc/ directory.
   * Works in both desktop (file://) and web (vscode-extension://) VS Code.
   */
  sfdxTypingsDir?: string;
};

/**
 * Discovers LWC and Aura namespace roots and configures the LWC workspace.
 */
export class LWCWorkspaceContext {
  public type!: WorkspaceType;
  public readonly workspaceRoots: NormalizedPath[];

  private findNamespaceRootsUsingTypeCache: () => Promise<{ lwc: string[]; aura: string[] }>;
  private readonly initSfdxProjectConfigCache: () => Promise<SfdxProjectConfig>;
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
    private readonly fileSystemAccessor: WorkspaceContextFileSystem,
    connection?: Connection,
    options?: LWCWorkspaceContextOptions
  ) {
    this.workspaceRoots = Arr.ensure(workspaceRoots);

    this.findNamespaceRootsUsingTypeCache = memoize(() => this.findNamespaceRootsUsingType());
    this.initSfdxProjectConfigCache = memoize(() =>
      readSfdxProjectConfig(this.workspaceRoots[0], this.fileSystemAccessor)
    );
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
    const extension = getExtension(document);
    const isAuraExtension = AURA_EXTENSIONS.has(extension);
    const languageIdMatches =
      document.languageId === 'html' || document.languageId === 'aura' || (isAuraExtension && !document.languageId);
    return languageIdMatches && isAuraExtension && (await this.isInsideAuraRoots(document));
  }

  private async isInsideAuraRoots(document: TextDocument): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const file = normalizePath(toResolvedPath(document.uri));
    return this.workspaceRoots.some(ws => pathStartsWith(file, ws)) && this.isFileInsideAuraRoots(file);
  }

  public async isFileInsideModulesRoots(file: string): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const normalizedFile = normalizePath(file);
    const namespaceRoots = await this.findNamespaceRootsUsingTypeCache();
    return namespaceRoots.lwc.some(root => pathStartsWith(normalizedFile, root));
  }

  private async isFileInsideAuraRoots(file: string): Promise<boolean> {
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const normalizedFile = normalizePath(file);
    return (await this.findNamespaceRootsUsingTypeCache()).aura.some(root => pathStartsWith(normalizedFile, root));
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
        // Discover lwc/aura roots within each registered package directory from sfdx-project.json.
        // Scoping the search per package prevents picking up unregistered folders that happen to
        // contain an lwc/ directory.
        const config = await this.initSfdxProjectConfigCache();
        return Effect.forEach(
          this.workspaceRoots.flatMap(root =>
            config.packageDirectories.map(pkg => normalizePath(path.join(root, pkg.path)))
          ),
          pkgRoot =>
            this.fileSystemAccessor.findFilesWithGlob('**/{lwc,aura}/**', pkgRoot).pipe(
              Effect.map(files => {
                // The glob is relative to pkgRoot; namespace names above it aren't matches.
                const rootsFor = (namespace: 'lwc' | 'aura') =>
                  namespaceDirs(namespace)(
                    files.filter(file => file.slice(pkgRoot.length).split('/').slice(0, -1).includes(namespace))
                  );
                return { lwc: rootsFor('lwc'), aura: rootsFor('aura') };
              })
            )
        ).pipe(
          Effect.map(packages => ({ lwc: packages.flatMap(pkg => pkg.lwc), aura: packages.flatMap(pkg => pkg.aura) })),
          Effect.runPromise
        );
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
    // Normalize file path to ensure consistent format (especially Windows drive letter casing and path separators)
    const resolvedPath = toResolvedPath(document.uri);
    const file = normalizePath(resolvedPath);

    const match = Arr.findFirst(this.workspaceRoots, ws => {
      // Normalize workspace root to ensure consistent format
      const normalizedWs = normalizePath(ws);

      // For memfs:// URIs, workspace roots don't have leading slashes, but toResolvedPath returns paths with leading slashes
      // For file:// URIs, both workspace roots and resolved paths have leading slashes
      // So we need to match the file path format to the workspace root format
      // Workspace root doesn't have leading slash (memfs case), but file path does - remove it
      const normalizedFile =
        !normalizedWs.startsWith('/') && file.startsWith('/') && !file.startsWith('//')
          ? normalizePath(file.substring(1))
          : file;

      return pathStartsWith(normalizedFile, normalizedWs) ? Option.some(normalizedFile) : Option.none();
    });
    // isFileInsideModulesRoots expects paths in the same format as namespace roots.
    return Option.isSome(match) && this.isFileInsideModulesRoots(match.value);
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
    // TODO: This should be moved into configureProject after dev preview
    await Effect.suspend(() =>
      this.connection
        ? this.writeTsconfigJson()
        : Effect.fail(new UnknownError(new Error('LSP connection not set. Cannot create files.')))
    ).pipe(
      Effect.tapError(error => Effect.sync(() => Logger.error('configureProjectForTs: Error occurred:', error.cause))),
      Effect.result,
      Effect.runPromise,
      promise => promise.then(Result.getOrThrowWith(error => error.cause))
    );
  }

  private readonly writeTsconfigJson = Effect.fn('LWCWorkspaceContext.writeTsconfigJson')(function* (
    this: LWCWorkspaceContext
  ) {
    if (this.type !== 'SFDX') {
      return;
    }
    // Write tsconfig.sfdx.json first
    const baseTsConfigPath = yield* Effect.try(() => path.join(this.workspaceRoots[0], '.sfdx', 'tsconfig.sfdx.json'));

    yield* this.fileSystemAccessor
      .updateFileContentEffect(baseTsConfigPath, JSON.stringify(baseTsConfigJson, null, 4))
      .pipe(
        Effect.tapError(error =>
          Effect.sync(() => Logger.error('writeTsconfigJson: Error reading/writing base tsconfig:', error))
        ),
        Effect.mapError(error => new UnknownError(error))
      );

    // Write to the tsconfig.json in each module subdirectory
    const tsConfigTemplate = JSON.stringify(tsConfigTemplateJson, null, 4);

    const forceignore = path.join(this.workspaceRoots[0], '.forceignore');
    // TODO: We should only be looking through modules that have TS files
    const modulesDirs = yield* Effect.tryPromise(() =>
      getModulesDirs(this.type, this.workspaceRoots, this.fileSystemAccessor, this.initSfdxProjectConfigCache)
    );

    yield* Effect.forEach(
      modulesDirs,
      modulesDir =>
        Effect.gen({ self: this }, function* () {
          const tsConfigPath = path.join(modulesDir, 'tsconfig.json');

          // Check if tsconfig.json already exists to avoid overwriting user customizations
          if (!(yield* Effect.tryPromise(() => this.fileSystemAccessor.fileExists(tsConfigPath)))) {
            const content = yield* Effect.try(() =>
              ejs.render(tsConfigTemplate, {
                project_root: relativePath(path.dirname(tsConfigPath), this.workspaceRoots[0])
              })
            );
            yield* this.fileSystemAccessor
              .updateFileContentEffect(tsConfigPath, content)
              .pipe(Effect.mapError(error => new UnknownError(error)));
          }
          yield* updateForceIgnoreFile(forceignore, true, this.fileSystemAccessor).pipe(
            Effect.mapError(error => new UnknownError(error))
          );
        }),
      { discard: true }
    );
  });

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
    const modulesDirs = await getModulesDirs(
      this.type,
      this.workspaceRoots,
      this.fileSystemAccessor,
      this.initSfdxProjectConfigCache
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

            return yield* fs.updateFileContentEffect(jsconfigPath, JSON.stringify(mergedConfig, null, JSON_INDENT));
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
          yield* fs.updateFileContentEffect(jsconfigPath, JSON.stringify(config, null, JSON_INDENT));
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
    await Effect.runPromise(updateForceIgnoreFile(forceignorePath, false, this.fileSystemAccessor));
  }

  private async writeCoreJsconfig(): Promise<void> {
    const modulesDirs = await getModulesDirs(
      this.type,
      this.workspaceRoots,
      this.fileSystemAccessor,
      this.initSfdxProjectConfigCache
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
            return Effect.gen({ self: this }, function* () {
              const coreDir = this.type === 'CORE_ALL' ? this.workspaceRoots[0] : path.dirname(this.workspaceRoots[0]);
              const relativeCoreRoot = relativePath(modulesDir, coreDir);
              const typingsInclude = `${relativeCoreRoot}/.vscode/typings/lwc/**/*.d.ts`;
              const config = {
                ...jsconfigCore,
                include: [...jsconfigCore.include, typingsInclude]
              };

              const existingConfigContent = yield* Effect.tryPromise(() =>
                this.fileSystemAccessor.getFileContent(jsconfigPath)
              );
              if (existingConfigContent) {
                const existingConfig = Result.try((): unknown => JSON.parse(existingConfigContent));
                if (Result.isSuccess(existingConfig) && areJsonValuesEqual(config, existingConfig.success)) {
                  return;
                }
              }

              yield* this.fileSystemAccessor.updateFileContentEffect(
                jsconfigPath,
                JSON.stringify(config, null, JSON_INDENT)
              );
            }).pipe(
              Effect.mapError(error => new ProjectConfigError({ message: getMessageFromError(error) })),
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
        Effect.gen({ self: this }, function* () {
          const sourceUri = `${base}/${name}`;
          const destPath = path.join(typingsDir, name);
          const content = yield* Effect.tryPromise(() => this.fileSystemAccessor.getFileContent(sourceUri));
          if (content) {
            yield* this.fileSystemAccessor.updateFileContentEffect(destPath, content);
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
