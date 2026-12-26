/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isNotUndefined, isObject } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { basename, extname, join, type ParsedPath, parse as parsePath, relative, resolve, sep } from 'node:path';
import { type FileEvent, FileChangeType } from 'vscode-languageserver';
import { type TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { type BaseWorkspaceContext } from './baseContext';
import { type LspFileSystemAccessor } from './providers/lspFileSystemAccessor';
import { type PackageJson, PackageJsonSchema } from './types/packageJson';

export type SfdxTsConfig = {
  compilerOptions?: {
    paths?: TsConfigPaths;
  };
};

export type TsConfigPaths = Record<string, string[]>;

export const toResolvedPath = (uri: string): string => {
  const parsed = URI.parse(uri);
  // For file:// URIs, use fsPath (handles Windows paths correctly)
  // For other schemes (memfs://, etc.), use path property
  // If no scheme is present (plain path), treat it as a file path
  const pathToResolve = parsed.scheme === 'file' ? parsed.fsPath : parsed.scheme ? parsed.path : uri;
  return resolve(pathToResolve);
};

const isLWCRootDirectory = (context: BaseWorkspaceContext, uri: string): boolean => {
  if (context.type === 'SFDX') {
    const file = toResolvedPath(uri);
    return file.endsWith('lwc');
  }
  return false;
};

export const isLWCRootDirectoryCreated = (context: BaseWorkspaceContext, changes: FileEvent[]): boolean =>
  changes.some(event => event.type === FileChangeType.Created && isLWCRootDirectory(context, event.uri));

const unixify = (filePath: string): string => filePath.replaceAll('\\', '/');

/**
 * Branded type for normalized paths.
 * This ensures type safety by preventing mixing normalized and non-normalized paths.
 */
export type NormalizedPath = string & { readonly __brand: 'NormalizedPath' };

/**
 * Normalizes a path for consistent storage and matching in LspFileSystemAccessor.
 * Converts backslashes to forward slashes (unixify) and normalizes Windows drive letters to lowercase.
 * This ensures paths match regardless of drive letter casing (Windows file system is case-insensitive,
 * but JavaScript Map keys are case-sensitive).
 *
 * @returns A branded NormalizedPath type to prevent mixing with non-normalized paths
 */
export const normalizePath = (filePath: string): NormalizedPath => {
  const unixified = unixify(filePath);
  // Normalize Windows drive letter to lowercase (e.g., "D:/path" -> "d:/path")
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return unixified.replace(/^([A-Z]):/, (_match: string, drive: string) => `${drive.toLowerCase()}:`) as NormalizedPath;
};

export const relativePath = (from: string, to: string): string => unixify(relative(from, to));

export const pathStartsWith = (path: string, root: string): boolean => {
  if (process.platform === 'win32') {
    return path.toLowerCase().startsWith(root.toLowerCase());
  }
  return path.startsWith(root);
};

export const getExtension = (textDocument: TextDocument): string => {
  const filePath = URI.parse(textDocument.uri).fsPath;
  return filePath ? extname(filePath) : '';
};

export const getBasename = (textDocument: TextDocument): string => {
  const filePath = URI.parse(textDocument.uri).fsPath;
  const ext = extname(filePath);
  return filePath ? basename(filePath, ext) : '';
};

export const memoize = <T>(fn: () => T): (() => T) => {
  // eslint-disable-next-line functional/no-let -- Memoization retains the first defined result across calls, including in-flight Promises.
  let cache: T | undefined;
  return (): T => {
    if (isNotUndefined(cache)) {
      return cache;
    }
    cache = fn();
    return cache;
  };
};

/** Parse JSONC (JSON with comments) synchronously without ESM dynamic import. Used so Jest on Windows (Node 24) does not hit ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG. */
const parseJsoncSync = (text: string): Record<string, unknown> => {
  const cleaned = text
    .replaceAll(/\/\/.*$/gm, '')
    .replaceAll(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(/,(\s*[}\]])/g, '$1');
  const parsed = Result.try((): unknown => JSON.parse(cleaned)).pipe(Result.getOrUndefined);
  return isObject(parsed) ? parsed : {};
};

export const readJsonSync = (file: string, fileSystemAccessor: LspFileSystemAccessor): Promise<SfdxTsConfig> =>
  Effect.tryPromise(() => fileSystemAccessor.getFileContent(file)).pipe(
    Effect.map(content => (content ? parseJsoncSync(content) : {})),
    Effect.catch(({ cause }) =>
      Console.log(`onIndexCustomComponents(LOTS): Error reading jsconfig ${file}`, cause).pipe(Effect.as({}))
    ),
    Effect.runPromise
  );

export const writeJson = async (
  file: string,
  json: SfdxTsConfig,
  fileSystemAccessor: LspFileSystemAccessor
): Promise<void> => {
  const content = JSON.stringify(json, null, 4);
  await fileSystemAccessor.updateFileContent(`${file}`, content);
};

type ReadFileFs =
  | { readFileContent: (path: string) => Promise<string | undefined> }
  | { getFileContent: (path: string) => Promise<string | undefined> };

const getContent = (fs: ReadFileFs, path: string): Promise<string | undefined> =>
  'readFileContent' in fs ? fs.readFileContent(path) : fs.getFileContent(path);

const decodePackageJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.StructWithRest(PackageJsonSchema, [Schema.Record(Schema.String, Schema.Unknown)]))
);

/** Reads and parses the package.json at the given root directory. Returns `undefined` if not found, unparseable, or not a valid PackageJson shape. */
export const readPackageJson = async (root: string, fs: ReadFileFs): Promise<PackageJson | undefined> =>
  decodePackageJson(await getContent(fs, join(root, 'package.json'))).pipe(Option.getOrUndefined);

// TODO investigate more why this happens
const splitPath = (filePath: ParsedPath): string[] =>
  // Windows paths sometimes use forward slashes.
  filePath.dir.split(sep === '\\' && !filePath.dir.includes('\\') ? '/' : sep);

/**
 * Extracts a component name from a file path.
 * For SFDX projects, uses namespace 'c'. For non-SFDX, extracts namespace from path.
 * Returns null if the file name doesn't match the parent directory name.
 *
 * @param file - The file path
 * @param sfdxProject - Whether this is an SFDX project
 * @param converter - Function to convert namespace and tag to final component name
 * @returns The component name or null if extraction fails
 */
export const nameFromFile = (
  file: string,
  sfdxProject: boolean,
  converter: (a: string, b: string) => string
): string | null => {
  const filePath = parsePath(file);
  const fileName = filePath.name;
  const pathElements = splitPath(filePath);
  const parentDirName = pathElements.pop();
  if (fileName === parentDirName) {
    const namespace = sfdxProject ? 'c' : pathElements.pop();
    return converter(namespace ?? '', parentDirName);
  }
  return null;
};

/**
 * Extracts a component name from a directory path.
 * For SFDX projects, uses namespace 'c'. For non-SFDX, extracts namespace from path.
 *
 * @param file - The directory path
 * @param sfdxProject - Whether this is an SFDX project
 * @param converter - Function to convert namespace and tag to final component name
 * @returns The component name
 */
export const nameFromDirectory = (
  file: string,
  sfdxProject: boolean,
  converter: (a: string, b: string) => string
): string => {
  const filePath = parsePath(file);
  return sfdxProject ? converter('c', filePath.name) : converter(splitPath(filePath).pop() ?? '', filePath.name);
};
