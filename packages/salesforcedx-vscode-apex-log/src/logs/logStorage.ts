/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { ExecuteAnonymousResult, FsService } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import { FileType } from 'vscode';
import { type URI, Utils } from 'vscode-uri';

const DEBUG_LOGS_SUBPATH = ['.sfdx', 'tools', 'debug', 'logs'] as const;
const EXEC_ANON_FOLDER_PREFIX = 'execute-anonymous-';

const getLogsDirUri = Effect.fn('LogStorage.getLogsDirUri')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());
  return Utils.joinPath(workspaceInfo.uri, ...DEBUG_LOGS_SUBPATH);
});

/** Resolve the debug logs directory URI. Caller typically creates it before use. */
export const getDebugLogsDir = Effect.fn('LogStorage.getDebugLogsDir')(function* () {
  return yield* getLogsDirUri();
});

export type SavedLog = {
  readonly uri: URI;
  readonly apexLogId?: string;
  readonly startTime?: string;
  readonly anonymousApex?: boolean;
};

const APEX_LOG_ID = /^07L[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;
const ANONYMOUS_RUN_NAME = /^execute-anonymous-(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})(?:-(.+))?$/;
const getApexLogId = (value: string | undefined): string | undefined =>
  isNotUndefined(value) && APEX_LOG_ID.test(value) ? value : undefined;

const readLogDirectory = (fs: FsService['Service'], uri: URI) =>
  fs.readDirectoryWithTypes(uri).pipe(
    Effect.catchTag('FsServiceError', error => {
      const cause = error.cause;
      return 'code' in cause && (cause.code === 'ENOENT' || cause.code === 'FileNotFound')
        ? Effect.succeed([])
        : Effect.fail(error);
    })
  );

const readSavedLog = Effect.fn('LogStorage.readSavedLog')(function* (
  fs: FsService['Service'],
  entry: { readonly uri: URI; readonly type: FileType }
) {
  const name = Utils.basename(entry.uri);
  if (entry.type & FileType.File && name.endsWith('.log')) {
    return { uri: entry.uri, apexLogId: getApexLogId(name.slice(0, -4)) } satisfies SavedLog;
  }
  const run = entry.type & FileType.Directory && ANONYMOUS_RUN_NAME.exec(name);
  if (!run) return undefined;

  const runFiles = yield* readLogDirectory(fs, entry.uri);
  const log = runFiles.find(file => file.type & FileType.File && Utils.basename(file.uri) === 'debug.log');
  return (
    log &&
    ({
      uri: log.uri,
      apexLogId: getApexLogId(run[4]),
      startTime: `${run[1]}:${run[2]}:${run[3]}Z`,
      anonymousApex: true
    } satisfies SavedLog)
  );
});

export const listSavedLogs = Effect.fn('LogStorage.listSavedLogs')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.v2.services.FsService;
  const directory = yield* getLogsDirUri();
  const entries = yield* readLogDirectory(fs, directory);
  return yield* Effect.forEach(entries, entry => readSavedLog(fs, entry), { concurrency: 8 }).pipe(
    Effect.map(Arr.filter(isNotUndefined))
  );
});

/** Log IDs already saved in execute-anonymous folders. Used by poller to avoid duplicates. */
export const getExecAnonLogIds = Effect.fn('LogStorage.getExecAnonLogIds')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const dirUri = yield* getLogsDirUri();
  const entries = yield* api.v2.services.FsService.use(service => service.readDirectory(dirUri)).pipe(
    Effect.catch(() => Effect.succeed([]))
  );
  const idResults = yield* Effect.all(
    entries.map(entryUri =>
      Effect.gen(function* () {
        const name = Utils.basename(entryUri);
        if (!name.startsWith(EXEC_ANON_FOLDER_PREFIX)) return undefined;
        const isDir = yield* api.v2.services.FsService.use(service => service.isDirectory(entryUri));
        if (!isDir) return undefined;
        const match = name.match(/^execute-anonymous-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)$/);
        return match?.[1];
      })
    )
  );
  return new Set(idResults.filter(isNotUndefined));
});

export const getDownloadedLogUri = (logId: string) =>
  getLogsDirUri().pipe(Effect.map(directory => Utils.joinPath(directory, `${logId}.log`)));

/** Write log body to {logId}.log, return the file URI. */
export const saveLog = Effect.fn('LogStorage.saveLog')(function* (logId: string, body: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fileUri = yield* getDownloadedLogUri(logId);
  yield* api.v2.services.FsService.use(service => service.writeFile(fileUri, body));
  return fileUri;
});

/** Save log to disk and open in editor. */
export const saveAndOpenLog = Effect.fn('LogStorage.saveAndOpenLog')(function* (logId: string, body: string) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.v2.services.FsService;
  const fileUri = yield* getDownloadedLogUri(logId);
  yield* fs.safeWriteFile(fileUri, body);
  yield* fs.showTextDocument(fileUri);
});

type ResultWithExecutedAt = ExecuteAnonymousResult & { executedAt: string; logId?: string };

/** Save execute-anonymous to a folder: result.json, script.apex, debug.log (raw Apex log format). Returns logUri for caller to open on demand. */
export const saveExecResult = Effect.fn('LogStorage.saveExecResult')(function* (
  code: string,
  result: ExecuteAnonymousResult,
  logBody: string,
  logId?: string
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const dirUri = yield* getLogsDirUri();
  const timestamp = DateTime.formatIso(yield* DateTime.now)
    .replaceAll(/[:.]/g, '-')
    .slice(0, 19);
  const folderName = logId
    ? `${EXEC_ANON_FOLDER_PREFIX}${timestamp}-${logId}`
    : `${EXEC_ANON_FOLDER_PREFIX}${timestamp}`;
  const runDirUri = Utils.joinPath(dirUri, folderName);
  yield* api.v2.services.FsService.use(service => service.createDirectory(runDirUri));

  const resultWithExecutedAt: ResultWithExecutedAt = {
    ...result,
    executedAt: DateTime.formatIso(yield* DateTime.now),
    ...(isNotUndefined(logId) && { logId })
  };
  yield* Effect.all(
    [
      api.v2.services.FsService.use(service =>
        service.writeFile(Utils.joinPath(runDirUri, 'result.json'), JSON.stringify(resultWithExecutedAt, undefined, 2))
      ),
      api.v2.services.FsService.use(service => service.writeFile(Utils.joinPath(runDirUri, 'script.apex'), code)),
      api.v2.services.FsService.use(service => service.writeFile(Utils.joinPath(runDirUri, 'debug.log'), logBody))
    ],
    { concurrency: 'unbounded' }
  );

  return Utils.joinPath(runDirUri, 'debug.log');
});
