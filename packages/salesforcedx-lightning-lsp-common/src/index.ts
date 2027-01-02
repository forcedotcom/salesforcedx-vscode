/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { WorkspaceType } from './shared';

export const LIGHTNING_SETTINGS_SECTION = 'salesforcedx-vscode-lightning';

export {
  toResolvedPath,
  relativePath,
  pathStartsWith,
  getExtension,
  getBasename,
  memoize,
  readJsonSync,
  writeJson,
  readPackageJson,
  normalizePath,
  nameFromFile,
  nameFromDirectory
} from './utils';
export type { SfdxTsConfig, TsConfigPaths, NormalizedPath } from './utils';

// Re-export from shared
export { isLWC, getSfdxProjectFile, detectWorkspaceHelper, detectWorkspaceFromFiles } from './shared';
export type { WorkspaceType, WorkspaceFileSystem } from './shared';

// Re-export from indexer
export { getComponentLibraryLink } from './indexer/tagInfo';
export { attributeMarkdown } from './indexer/attributeInfo';
export type { AttributeInfo, DecoratorType, MemberType } from './indexer/attributeInfo';

// Re-export from other modules
export { Logger } from './logger';

// Re-export from decorators
export type {
  ClassMember,
  Location,
  Position,
  ClassMemberPropertyValue,
  DecoratorTargetType,
  DecoratorTargetProperty,
  DecoratorTargetMethod
} from './decorators';

// WORKSPACE_READ_FILE_REQUEST is used by server and client. registerWorkspaceReadFileHandler is
// client-only (uses effect-ext-utils/vscode); export it from ./workspaceReadFileHandler so the
// server bundle never loads it (server runs in a separate process without vscode).
export {
  WORKSPACE_READ_FILE_REQUEST,
  WORKSPACE_STAT_REQUEST,
  WORKSPACE_READ_DIRECTORY_REQUEST,
  WORKSPACE_FIND_FILES_REQUEST,
  WORKSPACE_DELETE_FILE_REQUEST
} from './lspCustomRequests';

// Re-export from file system providers
export { LspFileSystemAccessor } from './providers/lspFileSystemAccessor';
export type { DirectoryEntry, FileStat } from './types/fileSystemTypes';
export type { PackageJson } from './types/packageJson';

/**
 * Custom LSP notification sent by the LWC server when delayed initialization
 * is complete and the server is ready to serve requests.
 */
export const LWC_SERVER_READY_NOTIFICATION = 'custom/lwcServerReady';

// vscode-uri omits empty components in toJSON(), but its revive() signature requires them.
const UriComponent = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('')));
const UriComponentsSchema = Schema.Struct({
  scheme: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z\d+.-]*$/)),
  authority: UriComponent,
  path: UriComponent,
  query: UriComponent,
  fragment: UriComponent
});

export const LwcInitializationOptions = Schema.Struct({
  workspaceType: WorkspaceType,
  /** URI of the extension's bundled SFDX typings directory. */
  sfdxTypingsDir: Schema.optional(Schema.String),
  /** Package directory URI components. Omitted when project data is unavailable. */
  packageDirectoryUris: UriComponentsSchema.pipe(Schema.Array, Schema.optional)
});
export type LwcInitializationOptions = typeof LwcInitializationOptions.Encoded;

/**
 * Custom LSP notification sent by the Aura server when delayed initialization
 * is complete and the server is ready to serve requests.
 */
export const AURA_SERVER_READY_NOTIFICATION = 'custom/auraServerReady';

// Re-export from bundleRename
export {
  AURA_TYPE,
  LWC_TYPE,
  TEST_FOLDER,
  NotInBundleError,
  bundleFilePattern,
  getBundleUri,
  getBundleKind,
  hasFileNameCollision,
  normalizeComponentName
} from './bundleRename';
export type { LightningComponentKind } from './bundleRename';
