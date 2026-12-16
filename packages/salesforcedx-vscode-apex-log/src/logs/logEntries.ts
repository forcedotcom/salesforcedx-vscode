/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { ApexLogListItem } from '@salesforce/vscode-services/v2';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { Utils, type URI } from 'vscode-uri';
import { nls } from '../messages';
import { getDownloadedLogUri, saveAndOpenLog, type SavedLog } from './logStorage';

export type LogEntry = { readonly key: string; readonly time: number } & (
  | { readonly savedLog: SavedLog; readonly orgLog?: ApexLogListItem }
  | { readonly savedLog?: never; readonly orgLog: ApexLogListItem }
);

const apexLogKey = (logId: string) => logId.slice(0, 15);
const savedLogKey = (log: SavedLog) => (log.apexLogId ? apexLogKey(log.apexLogId) : log.uri.toString());

const logTime = (startTime?: string) =>
  Option.match(DateTime.make(Date.parse(startTime ?? '')), {
    onNone: () => Number.NEGATIVE_INFINITY,
    onSome: DateTime.toEpochMillis
  });

export const mergeLogs = (savedLogs: readonly SavedLog[], orgLogs: readonly ApexLogListItem[]): LogEntry[] => {
  const savedByKey = new Map(savedLogs.map(log => [savedLogKey(log), log]));
  const orgByKey = new Map(orgLogs.map(log => [apexLogKey(log.Id), log]));
  const org = [...orgByKey].map(([key, orgLog]): LogEntry => {
    const savedLog = savedByKey.get(key);
    return { key, time: logTime(orgLog.StartTime), orgLog, ...(savedLog && { savedLog }) };
  });
  const saved = [...savedByKey]
    .filter(([key]) => !orgByKey.has(key))
    .map(([key, savedLog]): LogEntry => ({ key, time: logTime(savedLog.startTime), savedLog }));
  return [...org, ...saved].toSorted((left, right) => right.time - left.time || left.key.localeCompare(right.key));
};

export const formatLogSize = (bytes: number): string =>
  bytes < 1024
    ? nls.localize('log_get_size_bytes', String(bytes))
    : bytes < 1024 * 1024
      ? nls.localize('log_get_size_kb', (bytes / 1024).toFixed(1))
      : nls.localize('log_get_size_mb', (bytes / (1024 * 1024)).toFixed(1));

export const logOperation = ({ orgLog, savedLog }: LogEntry): string => {
  if (orgLog) return orgLog.Operation ?? 'Api';
  if (!savedLog || savedLog.anonymousApex) return nls.localize('log_get_anonymous');
  return Utils.basename(savedLog.uri);
};

const openOrgLog = Effect.fn('ApexLog.openOrgLog')(function* (orgLog: ApexLogListItem, savedUri?: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.v2.services.FsService;
  const download = api.v2.services.ApexLogService.use(service => service.getLogBody(orgLog.Id)).pipe(
    Effect.flatMap(body => saveAndOpenLog(orgLog.Id, body))
  );
  const uri = savedUri ?? (yield* getDownloadedLogUri(orgLog.Id));
  if (!(yield* fs.isFile(uri))) return yield* download;
  return yield* fs.showTextDocument(uri).pipe(
    Effect.asVoid,
    Effect.catchTag('FsServiceError', () => download)
  );
});

export const openLog = Effect.fn('ApexLog.openLog')(function* ({ savedLog, orgLog }: LogEntry) {
  if (!savedLog) return yield* openOrgLog(orgLog);
  if (orgLog) return yield* openOrgLog(orgLog, savedLog.uri);
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  return yield* api.v2.services.FsService.use(service => service.showTextDocument(savedLog.uri)).pipe(Effect.asVoid);
});
