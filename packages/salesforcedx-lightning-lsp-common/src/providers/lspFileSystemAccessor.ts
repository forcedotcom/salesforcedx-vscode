/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getMessageFromError } from '@salesforce/effect-ext-utils/utils';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as path from 'node:path';
import {
  type Connection,
  ApplyWorkspaceEditRequest,
  CreateFile,
  Position,
  TextDocumentEdit,
  TextEdit,
  type WorkspaceEdit,
  type DocumentUri
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { Logger } from '../logger';
import {
  WORKSPACE_DELETE_FILE_REQUEST,
  WORKSPACE_READ_FILE_REQUEST,
  WORKSPACE_READ_DIRECTORY_REQUEST,
  WORKSPACE_STAT_REQUEST,
  WORKSPACE_FIND_FILES_REQUEST,
  type WorkspaceReadFileParams,
  type WorkspaceReadFileResult,
  type WorkspaceStatParams,
  type WorkspaceStatResult,
  type WorkspaceReadDirectoryParams,
  type WorkspaceReadDirectoryResult,
  type WorkspaceFindFilesParams,
  type WorkspaceFindFilesResult,
  type WorkspaceDeleteFileParams,
  type WorkspaceDeleteFileResult
} from '../lspCustomRequests';
import { type FileStat, type DirectoryEntry } from '../types/fileSystemTypes';
import { type NormalizedPath, normalizePath } from '../utils';

// --- Standalone helpers (no instance state) ---

class WorkspaceEditError extends Schema.TaggedError<WorkspaceEditError>()('WorkspaceEditError', {
  message: Schema.String
}) {}

class WorkspaceDeleteError extends Schema.TaggedError<WorkspaceDeleteError>()('WorkspaceDeleteError', {
  message: Schema.String
}) {}

/**
 * True when `s` is already a document URI (`scheme:…`), including `memfs:/dx-project/…` (no `//` authority).
 * Excludes Windows paths (`C:/…`) so they still go through path → URI conversion.
 */
const isDocumentUriString = (s: string): boolean => /^[a-z][\w+.-]*:/i.test(s) && !/^[A-Za-z]:[/\\]/i.test(s);

/**
 * Convert a URI to a normalized file path.
 * Web uses memfs (single scheme); desktop uses file://. Pass the workspace folder URI when in web to align path extraction.
 */
const uriToNormalizedPath = (uri: DocumentUri, workspaceFolderUri?: string): NormalizedPath =>
  Effect.try(() => {
    const parsedUri = URI.parse(uri);
    if (parsedUri.scheme === 'file') {
      return normalizePath(parsedUri.fsPath);
    }
    if (workspaceFolderUri) {
      const workspaceUri = URI.parse(workspaceFolderUri);
      if (workspaceUri.scheme === parsedUri.scheme) {
        const workspacePath = normalizePath(workspaceUri.fsPath || workspaceUri.path);
        const uriPath = parsedUri.path;
        if (parsedUri.path === workspaceUri.path) {
          return workspacePath.startsWith('/') ? normalizePath(workspacePath.substring(1)) : workspacePath;
        }
        if (uriPath.startsWith(workspaceUri.path)) {
          const relPathAfterWorkspace = uriPath.substring(workspaceUri.path.length);
          const cleanRelativePath = relPathAfterWorkspace.startsWith('/')
            ? relPathAfterWorkspace.substring(1)
            : relPathAfterWorkspace;
          const workspacePathNoSlash = workspacePath.startsWith('/') ? workspacePath.substring(1) : workspacePath;
          return cleanRelativePath
            ? normalizePath(path.join(workspacePathNoSlash, cleanRelativePath))
            : normalizePath(workspacePathNoSlash);
        }
      }
    }
    const filePath = parsedUri.path.startsWith('/') ? parsedUri.path.substring(1) : parsedUri.path;
    return normalizePath(filePath);
  }).pipe(
    Effect.catch(() => Effect.sync(() => normalizePath(uri.replace(/^[^:]+:\/\//, '')))),
    Effect.runSync
  );

/**
 * Convert a normalized file path to a URI. Web uses memfs; desktop uses file://. Pass the workspace folder URI when in web.
 */
const getFileUriForPath = (filePath: NormalizedPath, workspaceFolderUri?: string): string =>
  Effect.try(() => {
    if (workspaceFolderUri) {
      const workspaceUri = URI.parse(workspaceFolderUri);
      const workspacePath =
        workspaceUri.scheme === 'memfs'
          ? normalizePath(workspaceUri.path)
          : normalizePath(workspaceUri.fsPath || workspaceUri.path);
      const normalizedWorkspacePath =
        workspacePath.startsWith('/') && !workspacePath.startsWith('//') ? workspacePath.substring(1) : workspacePath;
      const normalizedFilePath =
        filePath.startsWith('/') && !filePath.startsWith('//') ? filePath.substring(1) : filePath;

      if (normalizedFilePath.startsWith(normalizedWorkspacePath) && workspaceUri.scheme === 'memfs') {
        const relativePath = normalizedFilePath.substring(normalizedWorkspacePath.length);
        const cleanRelativePath = relativePath.startsWith('/') ? relativePath.substring(1) : relativePath;
        const fullPath = cleanRelativePath ? `${workspaceUri.path}/${cleanRelativePath}` : workspaceUri.path;
        return URI.from({ scheme: workspaceUri.scheme, path: fullPath }).toString();
      }
    }
    return undefined;
  }).pipe(
    Effect.catch(({ cause }) =>
      Effect.sync(() => Logger.error(`[getFileUriForPath] Error: ${getMessageFromError(cause)}`, cause))
    ),
    Effect.flatMap(workspaceUri =>
      workspaceUri
        ? Effect.succeed(workspaceUri)
        : Effect.try(() => URI.file(filePath).toString()).pipe(
            Effect.catch(({ cause }) =>
              Effect.sync(() => {
                Logger.error(`[getFileUriForPath] Error for path ${filePath}: ${getMessageFromError(cause)}`, cause);
                return `file://${filePath}`;
              })
            )
          )
    ),
    Effect.runSync
  );

/**
 * Accesses the file system via the LSP client (no local cache).
 * Reads use workspace/readFile, workspace/stat, workspace/findFiles when configured.
 */
export class LspFileSystemAccessor {
  private workspaceFolderUri?: string;
  private connection?: Connection;

  /** Set the LSP connection used for workspace/readFile, workspace/stat, and workspace/findFiles. */
  public setConnection(connection: Connection): void {
    this.connection = connection;
  }

  /** Set workspace folder URI(s). In practice web has one memfs root, desktop has file://; we use the first. */
  public setWorkspaceFolderUris(uris: string[]): void {
    this.workspaceFolderUri = uris[0];
  }

  public uriToNormalizedPath(uri: DocumentUri): NormalizedPath {
    return uriToNormalizedPath(uri, this.workspaceFolderUri);
  }

  public getFileUriForPath(filePath: NormalizedPath): string {
    return getFileUriForPath(filePath, this.workspaceFolderUri);
  }

  public async getDirectoryListing(uri: NormalizedPath): Promise<DirectoryEntry[]> {
    const { connection } = this;
    if (!connection) return [];
    return Effect.tryPromise(() => {
      const fileUri = getFileUriForPath(uri, this.workspaceFolderUri);
      const params: WorkspaceReadDirectoryParams = { uri: URI.parse(fileUri) };
      return connection.sendRequest<WorkspaceReadDirectoryResult>(WORKSPACE_READ_DIRECTORY_REQUEST, params);
    }).pipe(
      Effect.map(result => {
        if (result?.error) {
          Logger.error(`[LspFileSystemAccessor] workspace/readDirectory failed for ${uri}: ${result.error}`);
          return [];
        }
        return result?.entries ?? [];
      }),
      Effect.catch(({ cause }) =>
        Effect.sync(() => {
          Logger.error(
            `[LspFileSystemAccessor] getDirectoryListing error for ${uri}: ${getMessageFromError(cause)}`,
            cause
          );
          return [];
        })
      ),
      Effect.runPromise
    );
  }

  public async updateFileContent(uri: string, content: string): Promise<void> {
    return Effect.runPromise(this.updateFileContentEffect(uri, content));
  }

  public updateFileContentEffect(uri: string, content: string) {
    return Effect.suspend(() => {
      const normalizedUri = normalizePath(uri);
      const { connection } = this;
      if (connection) {
        const fileUri = getFileUriForPath(normalizedUri, this.workspaceFolderUri);
        const edit: WorkspaceEdit = {
          documentChanges: [
            CreateFile.create(fileUri, { overwrite: true }),
            TextDocumentEdit.create({ uri: fileUri, version: null }, [TextEdit.insert(Position.create(0, 0), content)])
          ]
        };
        return Effect.tryPromise({
          try: () =>
            connection.sendRequest(ApplyWorkspaceEditRequest.type, {
              label: `Create ${path.basename(normalizedUri)}`,
              edit
            }),
          catch: error => new WorkspaceEditError({ message: getMessageFromError(error) })
        }).pipe(
          Effect.catch(error => {
            const message = getMessageFromError(error);
            return message.includes('connection got disposed') || message.includes('Pending response rejected')
              ? Effect.void
              : Effect.fail(error);
          }),
          Effect.flatMap(result =>
            !result || result.applied
              ? Effect.void
              : Effect.fail(
                  new WorkspaceEditError({
                    message: `Failed to create file ${normalizedUri}: ${result.failureReason ?? 'Unknown error'}`
                  })
                )
          ),
          Effect.tapError(error =>
            Effect.sync(() =>
              Logger.error(`[LspFileSystemAccessor] Failed to create file via LSP: ${normalizedUri}`, error)
            )
          )
        );
      }
      return Effect.void;
    });
  }

  public async getFileContent(uri: string): Promise<string | undefined> {
    if (this.connection) {
      // If the caller already provides a full URI (e.g. file:///…, memfs:/dx-project/…), use it as-is.
      // Otherwise convert the filesystem path to the correct URI for the current workspace scheme.
      const fileUri = isDocumentUriString(uri) ? uri : getFileUriForPath(normalizePath(uri), this.workspaceFolderUri);
      const key = isDocumentUriString(uri) ? uri : normalizePath(uri);
      const params: WorkspaceReadFileParams = { uri: URI.parse(fileUri) };
      const result = await this.connection.sendRequest<WorkspaceReadFileResult>(WORKSPACE_READ_FILE_REQUEST, params);
      if (result.error) {
        Logger.error(`[LspFileSystemAccessor] workspace/readFile failed for ${key}: ${result.error}`);
        return undefined;
      }
      return result.content;
    }
    return undefined;
  }

  public async getFileStat(uri: string): Promise<FileStat | undefined> {
    if (!this.connection) {
      return undefined;
    }
    // Match getFileContent: callers pass full DocumentUris (file:///…, memfs:/dx-project/…). Do not run
    // getFileUriForPath + URI.file() on those — especially memfs, which uses a single slash after the scheme.
    const fileUri = isDocumentUriString(uri) ? uri : getFileUriForPath(normalizePath(uri), this.workspaceFolderUri);
    const params: WorkspaceStatParams = { uri: URI.parse(fileUri) };
    const result = await this.connection.sendRequest<WorkspaceStatResult>(WORKSPACE_STAT_REQUEST, params);
    if (result.error) {
      return undefined;
    }
    return result.stat;
  }

  public async fileExists(uri: string): Promise<boolean> {
    const stat = await this.getFileStat(uri);
    return stat?.exists ?? false;
  }

  public async findFilesWithGlobAsync(pattern: string, basePathOrUri: string): Promise<NormalizedPath[]> {
    return Effect.runPromise(this.findFilesWithGlob(pattern, basePathOrUri));
  }

  public findFilesWithGlob(pattern: string, basePathOrUri: string) {
    return Effect.suspend(() => {
      const { connection } = this;
      if (!connection) return Effect.succeed([]);
      return Effect.tryPromise(() => {
        const baseFolderUri = isDocumentUriString(basePathOrUri)
          ? basePathOrUri
          : getFileUriForPath(normalizePath(basePathOrUri), this.workspaceFolderUri);
        const params: WorkspaceFindFilesParams = { baseFolderUri, pattern };
        return connection.sendRequest<WorkspaceFindFilesResult>(WORKSPACE_FIND_FILES_REQUEST, params);
      }).pipe(
        Effect.timeout(Duration.seconds(8)),
        Effect.map(result =>
          result?.error || !result?.uris
            ? []
            : result.uris.map(uri => uriToNormalizedPath(uri, this.workspaceFolderUri))
        ),
        Effect.catchCause(() => Effect.succeed([]))
      );
    });
  }

  public async deleteFile(pathOrUri: string): Promise<void> {
    const { connection } = this;
    if (connection) {
      const key = normalizePath(pathOrUri);
      const fileUri = key.includes('://') ? key : getFileUriForPath(key, this.workspaceFolderUri);
      const deleteParams: WorkspaceDeleteFileParams = { uri: fileUri };
      return Effect.tryPromise({
        try: () => connection.sendRequest<WorkspaceDeleteFileResult>(WORKSPACE_DELETE_FILE_REQUEST, deleteParams),
        catch: error => new WorkspaceDeleteError({ message: getMessageFromError(error) })
      }).pipe(
        Effect.flatMap(result => {
          if (!result?.error) return Effect.void;
          Logger.error(`[LspFileSystemAccessor] workspace/deleteFile failed for ${fileUri}: ${result.error}`);
          return Effect.fail(new WorkspaceDeleteError({ message: result.error }));
        }),
        Effect.runPromise
      );
    }
  }
}
