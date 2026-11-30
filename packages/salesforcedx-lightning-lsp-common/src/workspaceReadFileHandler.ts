/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { FileStat, DirectoryEntry } from './types/fileSystemTypes';
import {
  type buildAllServicesLayer,
  type SalesforceVSCodeServicesApi,
  getMessageFromError
} from '@salesforce/effect-ext-utils';

import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import { isError } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { fileSystemErrorCode } from './fileSystemErrorCode';
import {
  WORKSPACE_READ_FILE_REQUEST,
  WORKSPACE_STAT_REQUEST,
  WORKSPACE_READ_DIRECTORY_REQUEST,
  WORKSPACE_FIND_FILES_REQUEST,
  WORKSPACE_DELETE_FILE_REQUEST,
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
} from './lspCustomRequests';

class InvalidStatResultError extends Schema.TaggedError<InvalidStatResultError>()('InvalidStatResultError', {
  message: Schema.String
}) {}

const isVscodeFileStat = (x: unknown): x is vscode.FileStat =>
  typeof x === 'object' && x !== null && 'type' in x && 'ctime' in x && 'mtime' in x && 'size' in x;

/** Client that can handle LSP requests (Node or Browser LanguageClient). */
type WorkspaceReadFileClient = {
  onRequest: <P, R>(method: string, handler: (params: P) => Promise<R>) => void;
};

const vscodeFileTypeToStatType = (vscodeType: vscode.FileType): 'file' | 'directory' =>
  vscodeType === vscode.FileType.Directory ? 'directory' : 'file';

const vscodeStatToFileStat = (vstat: vscode.FileStat): FileStat => ({
  type: vscodeFileTypeToStatType(vstat.type),
  ctime: vstat.ctime,
  mtime: vstat.mtime,
  size: vstat.size,
  exists: true
});

type WorkspaceFsService = Context.Tag.Service<SalesforceVSCodeServicesApi['services']['FsService']>;
type AllServicesLayer = ReturnType<typeof buildAllServicesLayer>;
type AllServicesRuntime = ManagedRuntime.ManagedRuntime<
  Layer.Layer.Success<AllServicesLayer>,
  Layer.Layer.Error<AllServicesLayer>
>;

type WorkspaceReadFileServices = {
  readonly fsService: WorkspaceFsService;
  readonly runPromise: AllServicesRuntime['runPromise'];
};

const logTo = (channel: Pick<vscode.OutputChannel, 'appendLine'>, msg: string) =>
  Effect.sync(() => channel.appendLine(msg));

/**
 * Register the workspace/readFile LSP request handler so the language server can request
 * file content from the client. The client uses FsService (from salesforcedx-vscode-services)
 * to read from the workspace, supporting both file:// and memfs:// in web.
 *
 * Call this from the extension after the language client has started. Only extensions that
 * have salesforcedx-vscode-services as an extensionDependency should use this.
 *
 * @param services FsService and Effect runner from the caller's long-lived runtime.
 * @param outputChannel Optional channel to log handler activity. Pass the extension's existing
 * output channel (e.g. channelService) so logs appear there rather than in a new dedicated channel.
 * When omitted, handler activity is not logged.
 */
export const registerWorkspaceReadFileHandler = (
  client: WorkspaceReadFileClient,
  services: WorkspaceReadFileServices,
  outputChannel?: Pick<vscode.OutputChannel, 'appendLine'>
): void => {
  const log = outputChannel ?? { appendLine: () => {} };
  const getFs = Effect.succeed(services.fsService);
  const run = services.runPromise;

  const handleReadFile = Effect.fn('WorkspaceHandler.readFile', {
    attributes: { telemetryIgnore: true }
  })(function* (params: WorkspaceReadFileParams) {
    const uri = URI.revive(params.uri);
    yield* logTo(log, `[readFile] request uri=${uri.toString()}`);
    const fs = yield* getFs;
    const content = yield* fs.readFile(uri);
    yield* logTo(log, '[readFile] success');
    return { content };
  });

  const handleStat = Effect.fn('WorkspaceHandler.stat', {
    attributes: { telemetryIgnore: true }
  })(function* (params: WorkspaceStatParams) {
    const uri = URI.revive(params.uri);
    yield* logTo(log, `[stat] request uri=${uri.toString()}`);
    const fs = yield* getFs;
    const vstat = yield* fs.stat(uri.toString());
    if (!isVscodeFileStat(vstat)) return yield* new InvalidStatResultError({ message: 'Invalid stat result' });
    const stat = vscodeStatToFileStat(vstat);
    yield* logTo(log, `[stat] success uri=${uri.toString()} type=${stat.type} size=${stat.size}`);
    return { stat };
  });

  const handleReadDirectory = Effect.fn('WorkspaceHandler.readDirectory', {
    attributes: { telemetryIgnore: true }
  })(function* (params: WorkspaceReadDirectoryParams) {
    const uri = URI.revive(params.uri);
    yield* logTo(log, `[readDirectory] request uri=${uri.toString()}`);
    const entries = yield* Effect.tryPromise(() => vscode.workspace.fs.readDirectory(uri));
    const result: DirectoryEntry[] = entries.map(([name, fileType]) => ({
      name,
      type: vscodeFileTypeToStatType(fileType),
      uri: Utils.joinPath(uri, name).toString()
    }));
    yield* logTo(log, `[readDirectory] success uri=${uri.toString()} entries=${result.length}`);
    return { entries: result };
  });

  const handleFindFiles = Effect.fn('WorkspaceHandler.findFiles', {
    attributes: { telemetryIgnore: true }
  })(function* (params: WorkspaceFindFilesParams) {
    const { baseFolderUri, pattern } = params;
    const baseUri = URI.parse(baseFolderUri);
    yield* logTo(log, `[findFiles] request baseFolderUri=${baseFolderUri} pattern=${pattern} scheme=${baseUri.scheme}`);
    const fs = yield* getFs;
    const uris = yield* fs.findFiles(new vscode.RelativePattern(baseUri, pattern));
    const urisStr = uris.map((u: URI) => u.toString());
    yield* logTo(log, `[findFiles] success pattern=${pattern} uris=${urisStr.length}`);
    return { uris: urisStr };
  });

  const handleDeleteFile = Effect.fn('WorkspaceHandler.deleteFile', {
    attributes: { telemetryIgnore: true }
  })(function* (params: WorkspaceDeleteFileParams) {
    const { uri } = params;
    yield* logTo(log, `[deleteFile] request uri=${uri}`);
    const fs = yield* getFs;
    yield* fs.deleteFile(uri);
    yield* logTo(log, `[deleteFile] success uri=${uri}`);
    return {};
  });

  client.onRequest<WorkspaceReadFileParams, WorkspaceReadFileResult>(WORKSPACE_READ_FILE_REQUEST, params =>
    handleReadFile(params).pipe(
      Effect.catchAll(e =>
        Effect.sync(() => {
          log.appendLine(`[readFile] error: ${getMessageFromError(e)}`);
          return { error: getMessageFromError(e), errorCode: fileSystemErrorCode(e) };
        })
      ),
      run
    )
  );

  client.onRequest<WorkspaceStatParams, WorkspaceStatResult>(WORKSPACE_STAT_REQUEST, params =>
    handleStat(params).pipe(
      Effect.catchAll(e =>
        Effect.sync(() => {
          log.appendLine(`[stat] error uri=${URI.revive(params.uri).toString()}: ${getMessageFromError(e)}`);
          return { error: getMessageFromError(e) || 'Unknown stat error', errorCode: fileSystemErrorCode(e) };
        })
      ),
      run
    )
  );

  client.onRequest<WorkspaceReadDirectoryParams, WorkspaceReadDirectoryResult>(
    WORKSPACE_READ_DIRECTORY_REQUEST,
    params =>
      handleReadDirectory(params).pipe(
        Effect.catchAll(e =>
          Effect.sync(() => {
            log.appendLine(`[readDirectory] error: ${getMessageFromError(e)}`);
            return { error: getMessageFromError(e), errorCode: fileSystemErrorCode(e) };
          })
        ),
        run
      )
  );

  client.onRequest<WorkspaceFindFilesParams, WorkspaceFindFilesResult>(WORKSPACE_FIND_FILES_REQUEST, params =>
    handleFindFiles(params).pipe(
      Effect.catchAll(e =>
        Effect.sync(() => {
          const message = getMessageFromError(e);
          const stack = isError(e) ? e.stack : undefined;
          log.appendLine(`[findFiles] error: ${message}`);
          if (typeof stack === 'string') log.appendLine(`[findFiles] stack: ${stack}`);
          return { error: message };
        })
      ),
      run
    )
  );

  client.onRequest<WorkspaceDeleteFileParams, WorkspaceDeleteFileResult>(WORKSPACE_DELETE_FILE_REQUEST, params =>
    handleDeleteFile(params).pipe(
      Effect.catchAll(e =>
        Effect.sync(() => {
          log.appendLine(`[deleteFile] error: ${getMessageFromError(e)}`);
          return { error: getMessageFromError(e) };
        })
      ),
      run
    )
  );
};
