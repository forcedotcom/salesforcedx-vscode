/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  type WorkspaceType,
  type LspFileSystemAccessor,
  normalizePath,
  type NormalizedPath
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Match from 'effect/Match';
import * as path from 'node:path';
import type { URI } from 'vscode-uri';
import { findFilesInPackageDirectories } from './packageDirectories';
import { fromMeta, declarationsFromCustomLabels, getDeclaration } from './typing';

const basenameRegex = new RegExp(/(?<name>[\w-_]+)\.[^/]+$/);

// visible for testing
export const pathBasename = (filename: string): string => {
  const parsedPath = path.parse(filename).base;
  const match = basenameRegex.exec(parsedPath);
  return match?.groups?.name ?? '';
};

export type TypingIndexerData = {
  workspaceRoot: NormalizedPath;
  typingsBaseDir: NormalizedPath;
  projectType: WorkspaceType;
  fileSystemAccessor: LspFileSystemAccessor;
  packageDirectoryUris?: readonly URI[];
};

export const diffItems = (items: string[], compareItems: string[]): string[] => {
  const compareBasenames = new Set(compareItems.map(pathBasename));
  return items.filter(item => !compareBasenames.has(pathBasename(item)));
};

export const getMetaFiles = (indexer: TypingIndexerData): Promise<NormalizedPath[]> =>
  findFilesInPackageDirectories(
    indexer.fileSystemAccessor,
    indexer.packageDirectoryUris ?? [],
    '**/{staticresources,contentassets,messageChannels}/*.{resource,asset,messageChannel}-meta.xml'
  );

export const getMetaTypings = (indexer: TypingIndexerData): Promise<NormalizedPath[]> =>
  indexer.fileSystemAccessor.findFilesWithGlobAsync('*.{messageChannel,resource,asset}.d.ts', indexer.typingsBaseDir);

export const createNewMetaTypings = async (indexer: TypingIndexerData): Promise<void> => {
  const newFiles = diffItems(await getMetaFiles(indexer), await getMetaTypings(indexer));
  for (const filename of newFiles) {
    const typing = fromMeta(filename);
    const uri = path.join(indexer.typingsBaseDir, typing.fileName);

    await indexer.fileSystemAccessor.updateFileContent(uri, getDeclaration(typing));
  }
};

export const deleteStaleMetaTypings = async (indexer: TypingIndexerData): Promise<void> => {
  if (!indexer.packageDirectoryUris) return;
  const staleTypings = diffItems(await getMetaTypings(indexer), await getMetaFiles(indexer));
  const filesToDelete: string[] = [];
  for (const filename of staleTypings) {
    const uri = normalizePath(filename);
    if (await indexer.fileSystemAccessor.fileExists(uri)) {
      filesToDelete.push(uri);
    }
  }
  for (const pathToDelete of filesToDelete) {
    await indexer.fileSystemAccessor.deleteFile(pathToDelete);
  }
};

export const saveCustomLabelTypings = async (indexer: TypingIndexerData): Promise<void> => {
  if (!indexer.packageDirectoryUris) return;
  const customLabelFiles = await findFilesInPackageDirectories(
    indexer.fileSystemAccessor,
    indexer.packageDirectoryUris,
    '**/labels/CustomLabels.labels-meta.xml'
  );
  const typings: string[] = [];
  for (const filename of customLabelFiles) {
    const uri = normalizePath(filename);
    if (await indexer.fileSystemAccessor.fileExists(uri)) {
      const content = await indexer.fileSystemAccessor.getFileContent(uri);
      if (content) {
        const data = Buffer.from(content, 'utf8');

        typings.push(await declarationsFromCustomLabels(data));
      }
    }
  }
  const fileContent = typings.join('\n');
  const customLabelTypingsPath = path.join(indexer.typingsBaseDir, 'customlabels.d.ts');
  if (fileContent.length > 0) {
    await indexer.fileSystemAccessor.updateFileContent(customLabelTypingsPath, fileContent);
  } else if (await indexer.fileSystemAccessor.fileExists(customLabelTypingsPath)) {
    await indexer.fileSystemAccessor.deleteFile(customLabelTypingsPath);
  }
};

export const getTypingsDir = (type: WorkspaceType, workspaceRoot: NormalizedPath): string | undefined =>
  Match.value(type).pipe(
    Match.when('SFDX', () => path.join(workspaceRoot, '.sfdx', 'typings', 'lwc')),
    Match.when('CORE_PARTIAL', () => path.join(workspaceRoot, '..', '.vscode', 'typings', 'lwc')),
    Match.when('CORE_ALL', () => path.join(workspaceRoot, '.vscode', 'typings', 'lwc')),
    Match.whenOr('STANDARD', 'STANDARD_LWC', 'MONOREPO', 'MONOREPO_LWC', 'UNKNOWN', () => undefined),
    Match.exhaustive
  );

/** Sets up the typings directory and runs the initial indexing pass for SFDX workspaces. */
export const initializeTypings = async ({
  workspaceRoot,
  fileSystemAccessor,
  projectType,
  packageDirectoryUris
}: Omit<TypingIndexerData, 'typingsBaseDir'>): Promise<TypingIndexerData | undefined> => {
  if (projectType === 'SFDX' && !packageDirectoryUris) return undefined;
  const typingsDir = getTypingsDir(projectType, workspaceRoot);
  if (typingsDir === undefined) return undefined;

  const data: TypingIndexerData = {
    workspaceRoot,
    typingsBaseDir: normalizePath(typingsDir),
    projectType,
    fileSystemAccessor,
    packageDirectoryUris
  };

  if (projectType === 'SFDX') {
    await createNewMetaTypings(data);
    await deleteStaleMetaTypings(data);
    await saveCustomLabelTypings(data);
  }

  return data;
};
