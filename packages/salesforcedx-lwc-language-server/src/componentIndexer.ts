/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { kebabcaseToCamelcase } from '@lwc/template-compiler';
import {
  type WorkspaceType,
  readJsonSync,
  type SfdxTsConfig,
  type TsConfigPaths,
  type LspFileSystemAccessor,
  normalizePath,
  Logger,
  type NormalizedPath
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Cause from 'effect/Cause';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { isNotNull } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as String from 'effect/String';
import * as path from 'node:path';
import { type Connection, type DocumentUri } from 'vscode-languageserver';
import type { URI } from 'vscode-uri';
import { detectWorkspaceHelper } from './detectWorkspaceHelper';
import { findFilesInPackageDirectories } from './packageDirectories';
import { type Tag, type TagAttrs, createTag, createTagFromFile, getTagName } from './tag';

const CUSTOM_COMPONENT_INDEX_PATH = path.join('.sfdx', 'indexes', 'lwc');
const CUSTOM_COMPONENT_INDEX_FILE = path.join(CUSTOM_COMPONENT_INDEX_PATH, 'custom-components.json');
const componentPrefixRegex = new RegExp(/^(?<type>c|lightning|interop){0,1}(?<delimiter>:|-{0,1})(?<name>[\w-]+)$/);

type ComponentIndexerAttributes = {
  workspaceRoot: NormalizedPath;
  fileSystemAccessor: LspFileSystemAccessor;
  workspaceType?: WorkspaceType;
  packageDirectoryUris?: readonly URI[];
};

const AURA_DELIMITER = ':';
const LWC_DELIMITER = '-';

const toTsConfigPath = (dir: string, fileName: string): string => {
  const componentPath = normalizePath(path.join(dir, fileName));
  // The TypeScript web server needs a leading slash for memfs paths.
  return /^(?:\/|[a-z]:\/)/i.test(componentPath) ? componentPath : `/${componentPath}`;
};

// Entry type matching fast-glob's Entry interface
export type Entry = {
  path: string;
  stats?: {
    mtime: Date;
  };
  dirent?: unknown; // Optional dirent for test compatibility
  name?: string; // Optional name for test compatibility
};

const tagEqualsFile = (tag: Tag, entry: Entry): boolean => {
  const fileMatch = tag.file === entry.path;
  const timeMatch = tag.updatedAt?.getTime() === entry.stats?.mtime.getTime();
  return fileMatch && timeMatch;
};

export const unIndexedFiles = (entries: Entry[], tags: Tag[]): Entry[] => {
  const unIndexed = entries.filter(entry => {
    const hasMatchingTag = tags.some(tag => tagEqualsFile(tag, entry));
    return !hasMatchingTag;
  });
  return unIndexed;
};

export default class ComponentIndexer {
  public readonly workspaceRoot: NormalizedPath;
  public workspaceType: WorkspaceType = 'UNKNOWN';
  public readonly tags: Map<string, Tag> = new Map();
  public readonly fileSystemAccessor: LspFileSystemAccessor;

  constructor(private readonly attributes: ComponentIndexerAttributes) {
    this.workspaceRoot = normalizePath(attributes.workspaceRoot);
    this.fileSystemAccessor = attributes.fileSystemAccessor;
    // Use provided workspace type if available, otherwise will be detected in init()
    if (attributes.workspaceType) {
      this.workspaceType = attributes.workspaceType;
    }
  }

  // visible for testing
  public async getComponentEntries(): Promise<Entry[]> {
    const files =
      this.workspaceType === 'SFDX'
        ? await this.findSfdxFiles('**/lwc/**/*.js')
        : await this.fileSystemAccessor.findFilesWithGlobAsync('**/*/modules/**/*.js', this.workspaceRoot);
    const components = [...new Set(files)].filter(file => {
      const { dir, name } = path.parse(file);
      return dir.endsWith(name);
    });
    return Effect.forEach(components, file =>
      Effect.promise(async () => {
        const stat = await this.fileSystemAccessor.getFileStat(file);
        return {
          path: file,
          stats: stat ? { mtime: DateTime.makeUnsafe(stat.mtime).pipe(DateTime.toDateUtc) } : undefined
        };
      })
    ).pipe(Effect.runPromise);
  }

  private async findSfdxFiles(pattern: string): Promise<NormalizedPath[]> {
    const { packageDirectoryUris } = this.attributes;
    return packageDirectoryUris
      ? findFilesInPackageDirectories(this.fileSystemAccessor, packageDirectoryUris, pattern)
      : [];
  }

  public getCustomData(): Tag[] {
    return Array.from(this.tags.values());
  }

  public findTagByName(query: string): Tag | null {
    return Result.try(() => {
      const matches = componentPrefixRegex.exec(query);
      if (!matches?.groups) {
        return this.tags.get(query) ?? null;
      }
      const { delimiter, name } = matches.groups;
      if (delimiter === AURA_DELIMITER && !/[-_]+/.test(name)) {
        return this.tags.get(name) ?? this.tags.get(String.camelToSnake(name)) ?? null;
      }
      if (delimiter === LWC_DELIMITER) {
        return this.tags.get(name) ?? this.tags.get(kebabcaseToCamelcase(`c-${name}`).slice(2)) ?? null;
      }
      return this.tags.get(query) ?? null;
    }).pipe(Result.getOrElse(() => null));
  }

  public findTagByURI(uri: DocumentUri): Tag | null {
    const normalizedPathString = this.fileSystemAccessor.uriToNormalizedPath(uri);
    const normalizedPath = normalizePath(normalizedPathString.replace(/\.html$/, '.js'));

    const found = Array.from(this.tags.values()).find(tag => {
      const tagPath = normalizePath(tag.file);
      const matches = tagPath === normalizedPath;
      return matches;
    });

    return found ?? null;
  }

  private async loadTagsFromIndex(): Promise<void> {
    const fs = this.fileSystemAccessor;
    const indexPath = path.join(this.workspaceRoot, CUSTOM_COMPONENT_INDEX_FILE);
    const tags = this.tags;
    await Effect.gen(function* () {
      if (!(yield* Effect.tryPromise(() => fs.fileExists(indexPath)))) return;
      const content = yield* Effect.tryPromise(() => fs.getFileContent(indexPath));
      if (!content) return;

      yield* Effect.try((): TagAttrs[] => JSON.parse(content)).pipe(
        Effect.flatMap(index =>
          Effect.forEach(
            index,
            data => createTag(data).pipe(Effect.tap(tag => Effect.sync(() => tags.set(getTagName(tag), tag)))),
            { discard: true }
          )
        )
      );
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          Logger.error(
            '[ComponentIndexer.loadTagsFromIndex] Error loading tags from index:',
            Cause.isUnknownError(error) ? error.cause : error
          );
        })
      ),
      Effect.runPromise
    );
  }

  public async persistCustomComponents(): Promise<void> {
    if (this.workspaceType === 'SFDX' && !this.attributes.packageDirectoryUris) return;
    const indexJsonString = JSON.stringify(this.getCustomData());

    // Store the component index data for the client to process
    await this.fileSystemAccessor.updateFileContent(
      path.join(this.workspaceRoot, CUSTOM_COMPONENT_INDEX_FILE),
      indexJsonString
    );
  }

  public insertSfdxTsConfigPath(filePaths: string[]) {
    // LspFileSystemAccessor.normalizePath() handles all normalization (unixify + drive letter case)
    const sfdxTsConfigPath = path.join(this.workspaceRoot, '.sfdx', 'tsconfig.sfdx.json');

    return Effect.gen({ self: this }, function* () {
      const sfdxTsConfig: SfdxTsConfig = yield* Effect.tryPromise(() =>
        readJsonSync(sfdxTsConfigPath, this.fileSystemAccessor)
      );
      const compilerOptions = (sfdxTsConfig.compilerOptions ??= { paths: {} });
      const configPaths = (compilerOptions.paths ??= {});
      // Update TypeScript path mappings to resolve LWC component imports (e.g., `c/myComponent`).
      filePaths.forEach(filePath => {
        const { dir, name: fileName } = path.parse(filePath);
        const componentFilePath = toTsConfigPath(dir, fileName);
        const paths = (configPaths[`c/${fileName}`] ??= []);
        if (!paths.includes(componentFilePath)) {
          paths.push(componentFilePath);
        }
      });
      yield* this.fileSystemAccessor.updateFileContentEffect(sfdxTsConfigPath, JSON.stringify(sfdxTsConfig, null, 4));
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          Logger.error(Cause.isUnknownError(error) ? error.cause : error);
        })
      ),
      Effect.when(Effect.tryPromise(() => this.fileSystemAccessor.fileExists(sfdxTsConfigPath))),
      Effect.asVoid
    );
  }

  // This is a temporary solution to enable automated LWC module resolution for TypeScript modules.
  // It is intended to update the path mapping in the .sfdx/tsconfig.sfdx.json file.
  // TODO: Once the LWC custom module resolution plugin has been developed in the language server
  // this can be removed.
  public async updateSfdxTsConfigPath(_connection?: Connection): Promise<void> {
    await this.refreshSfdxTsConfigPath().pipe(Effect.runPromise);
  }

  public refreshSfdxTsConfigPath() {
    if (this.workspaceType === 'SFDX' && !this.attributes.packageDirectoryUris) return Effect.void;
    const sfdxTsConfigPath = path.join(this.workspaceRoot, '.sfdx', 'tsconfig.sfdx.json');

    return Effect.gen({ self: this }, function* () {
      const content = yield* Effect.tryPromise(() => this.fileSystemAccessor.getFileContent(sfdxTsConfigPath));
      if (content) {
        const sfdxTsConfig: SfdxTsConfig = JSON.parse(content);
        // The assumption here is that sfdxTsConfig will not be modified by the user as
        // it is located in the .sfdx directory.
        sfdxTsConfig.compilerOptions ??= { paths: {} };
        sfdxTsConfig.compilerOptions.paths = yield* Effect.tryPromise(() => this.getTsConfigPathMapping());

        // Update the actual tsconfig file
        yield* this.fileSystemAccessor.updateFileContentEffect(sfdxTsConfigPath, JSON.stringify(sfdxTsConfig, null, 2));
      }
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          Logger.error(Cause.isUnknownError(error) ? error.cause : error);
        })
      ),
      Effect.when(Effect.tryPromise(() => this.fileSystemAccessor.fileExists(sfdxTsConfigPath))),
      Effect.asVoid
    );
  }

  // visible for testing
  public async getTsConfigPathMapping(): Promise<TsConfigPaths> {
    const files: TsConfigPaths = {};
    if (this.workspaceType === 'SFDX') {
      const filePaths = await this.findSfdxFiles('**/lwc/**/*.{js,ts}');
      filePaths.forEach(filePath => {
        const { dir, name: fileName } = path.parse(filePath);
        const folderName = path.basename(dir);
        if (folderName === fileName) {
          const componentName = `c/${fileName}`;
          const componentFilePath = toTsConfigPath(dir, fileName);
          files[componentName] ??= [];
          if (!files[componentName].includes(componentFilePath)) {
            files[componentName].push(componentFilePath);
          }
        }
      });
    }
    return files;
  }

  private async getUnIndexedFiles(): Promise<Entry[]> {
    const componentEntries = await this.getComponentEntries();
    const customData = this.getCustomData();
    const unIndexed = unIndexedFiles(componentEntries, customData);
    return unIndexed;
  }

  public async getStaleTags(): Promise<Tag[]> {
    const componentEntries = await this.getComponentEntries();

    return this.getCustomData().filter(tag => !componentEntries.some(entry => entry.path === tag.file));
  }

  public async init(): Promise<void> {
    // Only detect workspace type if not already provided
    if (this.workspaceType === 'UNKNOWN' || !this.attributes.workspaceType) {
      this.workspaceType = await detectWorkspaceHelper(this.attributes.workspaceRoot, this.fileSystemAccessor);
    }

    // Keep the persisted index when the client couldn't resolve package directories.
    if (this.workspaceType === 'SFDX' && !this.attributes.packageDirectoryUris) return;

    await this.loadTagsFromIndex();

    const unIndexedFilesResult = await this.getUnIndexedFiles();

    const promises = unIndexedFilesResult.map(async entry => {
      const tag = await createTagFromFile(entry.path, this.fileSystemAccessor, entry.stats?.mtime);
      return tag;
    });
    (await Promise.all(promises))
      .filter((tag): tag is Tag => isNotNull(tag))
      .forEach(tag => this.tags.set(getTagName(tag), tag));

    (await this.getStaleTags()).forEach(tag => this.tags.delete(getTagName(tag)));

    await this.persistCustomComponents();
  }
}
