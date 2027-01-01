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
  writeJson,
  type SfdxTsConfig,
  type TsConfigPaths,
  type LspFileSystemAccessor,
  normalizePath,
  Logger,
  type NormalizedPath
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as DateTime from 'effect/DateTime';
import { isNotNull } from 'effect/Predicate';
import * as String from 'effect/String';
import * as path from 'node:path';
import { type Connection, type DocumentUri } from 'vscode-languageserver';
import { URI, Utils } from 'vscode-uri';

import { getWorkspaceRoot, getSfdxPackageDirsPattern } from './baseIndexer';
import { detectWorkspaceHelper } from './detectWorkspaceHelper';

import { type Tag, type TagAttrs, createTag, createTagFromFile, getTagName } from './tag';

const CUSTOM_COMPONENT_INDEX_PATH = path.join('.sfdx', 'indexes', 'lwc');
const CUSTOM_COMPONENT_INDEX_FILE = path.join(CUSTOM_COMPONENT_INDEX_PATH, 'custom-components.json');
const componentPrefixRegex = new RegExp(/^(?<type>c|lightning|interop){0,1}(?<delimiter>:|-{0,1})(?<name>[\w-]+)$/);

type ComponentIndexerAttributes = {
  workspaceRoot: NormalizedPath;
  fileSystemAccessor: LspFileSystemAccessor;
  workspaceType?: WorkspaceType;
  /** First workspace folder URI (web virtual roots); used to stat `sfdx-project.json` when path strings are not real disk paths. */
  workspaceFolderUri?: DocumentUri;
};

const AURA_DELIMITER = ':';
const LWC_DELIMITER = '-';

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

/**
 * Expands brace patterns like {a,b} into multiple patterns
 */
const expandBraces = (pattern: string): string[] => {
  const braceMatch = pattern.match(/\{([^}]+)\}/);
  if (!braceMatch) {
    return [pattern];
  }

  const [fullMatch, alternatives] = braceMatch;
  const options = alternatives.split(',').map((opt: string) => opt.trim());
  const results: string[] = [];

  for (const option of options) {
    const expanded = pattern.replace(fullMatch, option);
    // Recursively expand any remaining braces
    results.push(...expandBraces(expanded));
  }

  return results;
};

/**
 * Traverses directories using LspFileSystemAccessor and matches files against a glob pattern.
 * Uses workspace/findFiles via findFilesWithGlobAsync when the provider has a connection;
 * no server-side file cache – discovery is done via the client.
 */
const findFilesWithGlob = async (
  pattern: string,
  fileSystemAccessor: LspFileSystemAccessor,
  basePath: string
): Promise<Entry[]> => {
  const normalizedBasePath = normalizePath(basePath);
  const patterns = expandBraces(pattern);

  const uris = await Promise.all(
    patterns?.map(async p => await fileSystemAccessor.findFilesWithGlobAsync(p, normalizedBasePath))
  );
  const merged = new Set<NormalizedPath>(uris?.flat().filter((uri): uri is NormalizedPath => uri !== undefined));
  const candidateUris = Array.from(merged);

  const basePathLower = normalizedBasePath.toLowerCase();
  const basePathWithSlash = `${basePathLower}/`;
  const results: Entry[] = [];

  for (const fileUri of candidateUris) {
    const fileUriLower = fileUri.toLowerCase();
    const startsWithCheck = fileUriLower.startsWith(basePathWithSlash) || fileUriLower === basePathLower;
    if (!startsWithCheck) {
      continue;
    }

    // Calculate relative path - if path.posix.relative fails (returns absolute path),
    // manually compute it by removing the base path prefix
    let relativePath = path.posix.relative(normalizedBasePath, fileUri);
    const isAbsoluteRelative = path.posix.isAbsolute(relativePath);
    if (isAbsoluteRelative) {
      // path.posix.relative failed (e.g., drive letter mismatch on Windows)
      // Since we've already verified the file is in the workspace via startsWith,
      // manually compute the relative path by removing the base path prefix
      if (fileUriLower.startsWith(basePathWithSlash)) {
        relativePath = fileUri.substring(normalizedBasePath.length + 1);
      } else if (fileUriLower === basePathLower) {
        // File is the workspace root itself
        relativePath = '.';
      } else {
        // Should not happen given the startsWith check above, but skip to be safe
        continue;
      }
    }

    const fileStat = await fileSystemAccessor.getFileStat(fileUri);
    results.push({
      path: fileUri,
      stats: fileStat
        ? {
            mtime: DateTime.makeUnsafe(fileStat.mtime).pipe(DateTime.toDateUtc)
          }
        : undefined
    });
  }

  return results;
};

export default class ComponentIndexer {
  public readonly workspaceRoot: NormalizedPath;
  public workspaceType: WorkspaceType = 'UNKNOWN';
  public readonly tags: Map<string, Tag> = new Map();
  public readonly fileSystemAccessor: LspFileSystemAccessor;

  constructor(private readonly attributes: ComponentIndexerAttributes) {
    this.workspaceRoot = getWorkspaceRoot(attributes.workspaceRoot);
    this.fileSystemAccessor = attributes.fileSystemAccessor;
    // Use provided workspace type if available, otherwise will be detected in init()
    if (attributes.workspaceType) {
      this.workspaceType = attributes.workspaceType;
    }
  }

  // visible for testing
  public async getComponentEntries(): Promise<Entry[]> {
    const filterDirMatchesName = (item: Entry): boolean => {
      const data = path.parse(item.path);
      return data.dir.endsWith(data.name);
    };

    if (this.workspaceType === 'SFDX') {
      // workspaceRoot is already normalized by getWorkspaceRoot()
      const packageDirsPattern = await getSfdxPackageDirsPattern(
        this.attributes.workspaceRoot,
        this.fileSystemAccessor
      );
      // Pattern matches: {packageDir}/**/*/lwc/**/*.js
      const sfdxPattern = `${packageDirsPattern}/**/*/lwc/**/*.js`;
      return (await findFilesWithGlob(sfdxPattern, this.fileSystemAccessor, this.workspaceRoot)).filter(
        filterDirMatchesName
      );
    }

    // For CORE_ALL and CORE_PARTIAL
    const defaultPattern = '**/*/modules/**/*.js';
    return (await findFilesWithGlob(defaultPattern, this.fileSystemAccessor, this.workspaceRoot)).filter(
      filterDirMatchesName
    );
  }

  public getCustomData(): Tag[] {
    return Array.from(this.tags.values());
  }

  public findTagByName(query: string): Tag | null {
    try {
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
    } catch {
      return null;
    }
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
    try {
      const indexPath: string = path.join(this.workspaceRoot, CUSTOM_COMPONENT_INDEX_FILE);

      if (await this.fileSystemAccessor.fileExists(indexPath)) {
        const content = await this.fileSystemAccessor.getFileContent(indexPath);
        if (content) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          const index: TagAttrs[] = JSON.parse(content);
          for (const data of index) {
            const info = await createTag(data);
            const tagName = getTagName(info);
            this.tags.set(tagName, info);
          }
        }
      }
    } catch (err) {
      Logger.error('[ComponentIndexer.loadTagsFromIndex] Error loading tags from index:', err);
    }
  }

  public async persistCustomComponents(): Promise<void> {
    const indexJsonString = JSON.stringify(this.getCustomData());

    // Store the component index data for the client to process
    await this.fileSystemAccessor.updateFileContent(
      path.join(this.workspaceRoot, CUSTOM_COMPONENT_INDEX_FILE),
      indexJsonString
    );
  }

  public async insertSfdxTsConfigPath(filePaths: string[]): Promise<void> {
    // LspFileSystemAccessor.normalizePath() handles all normalization (unixify + drive letter case)
    const sfdxTsConfigPath = path.join(this.workspaceRoot, '.sfdx', 'tsconfig.sfdx.json');

    const fileExists = await this.fileSystemAccessor.fileExists(sfdxTsConfigPath);

    if (fileExists) {
      try {
        const sfdxTsConfig: SfdxTsConfig = await readJsonSync(sfdxTsConfigPath, this.fileSystemAccessor);
        sfdxTsConfig.compilerOptions = sfdxTsConfig.compilerOptions ?? { paths: {} };
        sfdxTsConfig.compilerOptions.paths = sfdxTsConfig.compilerOptions.paths ?? {};
        // Update TypeScript path mappings to include component file paths.
        // This enables TypeScript to resolve LWC component imports (e.g., `c/myComponent`).
        // The loop mutates the config object by reference - changes are persisted when writeJsonSync is called.
        for (const filePath of filePaths) {
          const { dir, name: fileName } = path.parse(filePath);
          const componentName = `c/${fileName}`;
          let componentFilePath = normalizePath(path.join(dir, fileName));
          // For memfs:// URIs, ensure paths have a leading slash so TypeScript web server can properly resolve them
          // TypeScript web server needs absolute paths to convert to URIs for file watching
          // Without a leading slash, paths like "dx-project/force-app/..." might be misinterpreted as schemes
          // Windows absolute paths (e.g., "d:/path") should not get a leading slash added
          const isWindowsAbsolute = /^[A-Za-z]:[/\\]/.test(componentFilePath);
          if (!isWindowsAbsolute && !componentFilePath.startsWith('/') && !componentFilePath.startsWith('//')) {
            componentFilePath = normalizePath(`/${componentFilePath}`);
          }
          const paths = (sfdxTsConfig.compilerOptions.paths[componentName] ??= []);
          if (!paths.includes(componentFilePath)) {
            paths.push(componentFilePath);
          }
        }
        await writeJson(sfdxTsConfigPath, sfdxTsConfig, this.fileSystemAccessor);
      } catch (err) {
        Logger.error(err);
      }
    }
  }

  // This is a temporary solution to enable automated LWC module resolution for TypeScript modules.
  // It is intended to update the path mapping in the .sfdx/tsconfig.sfdx.json file.
  // TODO: Once the LWC custom module resolution plugin has been developed in the language server
  // this can be removed.
  public async updateSfdxTsConfigPath(_connection?: Connection): Promise<void> {
    const sfdxTsConfigPath = path.join(this.workspaceRoot, '.sfdx', 'tsconfig.sfdx.json');

    const fileExists = await this.fileSystemAccessor.fileExists(sfdxTsConfigPath);

    if (fileExists) {
      try {
        const content = await this.fileSystemAccessor.getFileContent(sfdxTsConfigPath);
        if (content) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          const sfdxTsConfig: SfdxTsConfig = JSON.parse(content);
          // The assumption here is that sfdxTsConfig will not be modified by the user as
          // it is located in the .sfdx directory.
          sfdxTsConfig.compilerOptions = sfdxTsConfig.compilerOptions ?? { paths: {} };
          sfdxTsConfig.compilerOptions.paths = await this.getTsConfigPathMapping();

          // Update the actual tsconfig file
          await this.fileSystemAccessor.updateFileContent(sfdxTsConfigPath, JSON.stringify(sfdxTsConfig, null, 2));
        }
      } catch (err) {
        Logger.error(err);
      }
    }
  }

  // visible for testing
  public async getTsConfigPathMapping(): Promise<TsConfigPaths> {
    const files: TsConfigPaths = {};
    if (this.workspaceType === 'SFDX') {
      // workspaceRoot is already normalized by getWorkspaceRoot()
      const packageDirsPattern = await getSfdxPackageDirsPattern(
        this.attributes.workspaceRoot,
        this.fileSystemAccessor
      );
      // Use **/* after lwc to match any depth (e.g., utils/meta/lwc/todo_util/todo_util.js)
      // Construct glob pattern with forward slashes (path.join uses backslashes on Windows)
      // Normalize packageDirsPattern to ensure forward slashes
      const normalizedPackageDirs = normalizePath(packageDirsPattern);
      const sfdxPattern = `${normalizedPackageDirs}/**/*/lwc/**/*.{js,ts}`;
      const filePaths = await findFilesWithGlob(sfdxPattern, this.fileSystemAccessor, this.workspaceRoot);
      for (const filePath of filePaths) {
        const { dir, name: fileName } = path.parse(filePath.path);
        const folderName = path.basename(dir);
        if (folderName === fileName) {
          const componentName = `c/${fileName}`;
          // Normalize path to ensure consistent forward slashes (path.join uses backslashes on Windows)
          let componentFilePath = normalizePath(path.join(dir, fileName));
          // For memfs:// URIs, ensure paths have a leading slash so TypeScript web server can properly resolve them
          // TypeScript web server needs absolute paths to convert to URIs for file watching
          // Without a leading slash, paths like "dx-project/force-app/..." might be misinterpreted as schemes
          // Windows absolute paths (e.g., "d:/path") should not get a leading slash added
          const isWindowsAbsolute = /^[A-Za-z]:[/\\]/.test(componentFilePath);
          if (!isWindowsAbsolute && !componentFilePath.startsWith('/') && !componentFilePath.startsWith('//')) {
            componentFilePath = normalizePath(`/${componentFilePath}`);
          }
          files[componentName] = files[componentName] ?? [];
          if (!files[componentName].includes(componentFilePath)) {
            files[componentName].push(componentFilePath);
          }
        }
      }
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

    // For SFDX workspaces, ensure sfdx-project.json is loaded before initializing
    if (this.workspaceType === 'SFDX') {
      const sfdxProjectRef = this.attributes.workspaceFolderUri
        ? Utils.joinPath(URI.parse(this.attributes.workspaceFolderUri), 'sfdx-project.json').toString()
        : normalizePath(path.join(this.attributes.workspaceRoot, 'sfdx-project.json'));
      if (!(await this.fileSystemAccessor.fileExists(sfdxProjectRef))) {
        return;
      }
    }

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
