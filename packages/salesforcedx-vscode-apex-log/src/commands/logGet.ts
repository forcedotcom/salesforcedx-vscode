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
import { isTagged } from 'effect/Predicate';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';
import { listSavedLogs, saveAndOpenLog, type SavedLog } from '../logs/logStorage';
import { nls } from '../messages';

type LogSource<Log> =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Ready'; readonly logs: readonly Log[] }
  | { readonly _tag: 'Unavailable'; readonly message: string };

type PickerState = {
  readonly saved: LogSource<SavedLog>;
  readonly org: LogSource<ApexLogListItem>;
};

type LogItem = vscode.QuickPickItem & {
  readonly key: string;
  readonly time: number;
} & (
    | { readonly savedLog: SavedLog; readonly orgLog?: ApexLogListItem }
    | { readonly savedLog?: never; readonly orgLog: ApexLogListItem }
  );

const formatLogSize = (bytes: number): string =>
  bytes < 1024
    ? nls.localize('log_get_size_bytes', String(bytes))
    : bytes < 1024 * 1024
      ? nls.localize('log_get_size_kb', (bytes / 1024).toFixed(1))
      : nls.localize('log_get_size_mb', (bytes / (1024 * 1024)).toFixed(1));

const logTime = (startTime?: string) =>
  Option.match(startTime ? DateTime.make(Date.parse(startTime)) : Option.none(), {
    onNone: () => ({ time: Number.NEGATIVE_INFINITY, detail: nls.localize('log_get_time_unknown') }),
    onSome: date => ({ time: DateTime.toEpochMillis(date), detail: DateTime.toDateUtc(date).toLocaleString() })
  });

const apexLogKey = (logId: string) => logId.slice(0, 15);
const savedLogKey = (log: SavedLog) => (log.apexLogId ? apexLogKey(log.apexLogId) : log.uri.toString());

const savedItem = (savedLog: SavedLog, orgLog?: ApexLogListItem): LogItem => ({
  key: savedLogKey(savedLog),
  label: orgLog
    ? orgLabel(orgLog)
    : `$(file-text) ${savedLog.anonymousApex ? nls.localize('log_get_anonymous') : Utils.basename(savedLog.uri)}`,
  description: orgLog
    ? nls.localize('log_get_saved_with_size', formatLogSize(orgLog.LogLength))
    : nls.localize('log_get_saved'),
  ...logTime(orgLog?.StartTime ?? savedLog.startTime),
  savedLog,
  ...(orgLog && { orgLog })
});

const orgLabel = (log: ApexLogListItem) => `$(file-text) ${log.LogUser?.Name ?? 'Unknown'} - ${log.Operation ?? 'Api'}`;

const orgItem = (orgLog: ApexLogListItem): LogItem => ({
  key: apexLogKey(orgLog.Id),
  label: orgLabel(orgLog),
  description: nls.localize('log_get_in_org', formatLogSize(orgLog.LogLength)),
  ...logTime(orgLog.StartTime),
  orgLog
});

const readyLogs = <Log>(source: LogSource<Log>): readonly Log[] => (source._tag === 'Ready' ? source.logs : []);

const pickerItems = ({ saved, org }: PickerState): LogItem[] => {
  const savedByKey = new Map(readyLogs(saved).map(log => [savedLogKey(log), log]));
  const orgById = new Map(readyLogs(org).map(log => [apexLogKey(log.Id), log]));
  const orgLogs = [...orgById.values()].map(log => {
    const savedLog = savedByKey.get(apexLogKey(log.Id));
    return savedLog ? savedItem(savedLog, log) : orgItem(log);
  });
  const savedOnly = [...savedByKey].filter(([key]) => !orgById.has(key)).map(([, log]) => savedItem(log));
  return [...orgLogs, ...savedOnly].toSorted(
    (left, right) => right.time - left.time || left.key.localeCompare(right.key)
  );
};

const loadSource = <Log, E, R>(load: Effect.Effect<readonly Log[], E, R>, onFailure: (error: E) => string) =>
  load.pipe(
    Effect.map(logs => ({ _tag: 'Ready', logs }) as const),
    Effect.catch(error =>
      Effect.logWarning('Could not list Apex debug logs', error).pipe(
        Effect.as({ _tag: 'Unavailable', message: onFailure(error) } as const)
      )
    )
  );

const renderPicker = (picker: vscode.QuickPick<LogItem>, state: PickerState) =>
  Effect.sync(() => {
    const activeKey = picker.activeItems[0]?.key;
    const items = pickerItems(state);
    const sources = [state.saved, state.org];
    const messages = sources.flatMap(source => (source._tag === 'Unavailable' ? [source.message] : []));
    picker.busy = sources.some(source => source._tag === 'Loading');
    picker.title =
      messages.length > 0
        ? messages.join(' · ')
        : !picker.busy && items.length === 0
          ? nls.localize('log_get_no_logs')
          : nls.localize('log_get_title');
    picker.items = items;
    const active = items.find(item => item.key === activeKey);
    if (active) picker.activeItems = [active];
  });

const selectLog = Effect.fn('ApexLog.selectLog')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const picker = yield* Effect.acquireRelease(
    Effect.sync(() => vscode.window.createQuickPick<LogItem>()),
    value => Effect.sync(() => value.dispose())
  );
  const loading = { _tag: 'Loading' } as const;
  const state = yield* SubscriptionRef.make<PickerState>({ saved: loading, org: loading });
  const refresh = yield* Queue.sliding<void>(1);
  const refreshButton = { iconPath: new vscode.ThemeIcon('refresh'), tooltip: nls.localize('log_get_refresh') };

  picker.placeholder = nls.localize('log_get_pick_log');
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.keepScrollPosition = true;
  picker.buttons = [refreshButton];
  yield* renderPicker(picker, yield* SubscriptionRef.get(state));
  yield* SubscriptionRef.changes(state).pipe(
    Stream.runForEach(next => renderPicker(picker, next)),
    Effect.forkScoped
  );
  yield* loadSource(listSavedLogs(), () => nls.localize('log_get_saved_unavailable')).pipe(
    Effect.flatMap(saved => SubscriptionRef.update(state, current => ({ ...current, saved }))),
    Effect.forkScoped
  );

  yield* Queue.offer(refresh, undefined);
  yield* Stream.fromQueue(refresh).pipe(
    Stream.runForEach(() =>
      Effect.gen(function* () {
        yield* SubscriptionRef.update(state, current => ({ ...current, org: loading }));
        const org = yield* loadSource(
          api.v2.services.ApexLogService.use(service => service.listLogs()),
          error =>
            isTagged('NoTargetOrgConfiguredError')(error)
              ? nls.localize('log_get_no_org')
              : nls.localize('log_get_org_unavailable')
        );
        yield* SubscriptionRef.update(state, current => ({ ...current, org }));
      })
    ),
    Effect.forkScoped
  );

  return yield* Effect.callback<Option.Option<LogItem>>(resume => {
    picker.onDidAccept(() => {
      const selected = picker.selectedItems[0] ?? picker.activeItems[0];
      if (selected) resume(Effect.succeed(Option.some(selected)));
    });
    picker.onDidHide(() => resume(Effect.succeed(Option.none())));
    picker.onDidTriggerButton(() => {
      Queue.offerUnsafe(refresh, undefined);
    });
    picker.show();
  }).pipe(Effect.map(Option.getOrUndefined), Effect.flatMap(promptService.considerUndefinedAsCancellation));
}, Effect.scoped);

const downloadLog = Effect.fn('ApexLog.downloadLog')(function* (orgLog: ApexLogListItem) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const body = yield* api.v2.services.ApexLogService.use(service => service.getLogBody(orgLog.Id));
  yield* saveAndOpenLog(orgLog.Id, body);
});

export const logGetCommand = Effect.fn('ApexLog.Command.logGet')(function* () {
  const selected = yield* selectLog();
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.v2.services.FsService;
  const { savedLog, orgLog } = selected;
  if (!savedLog) return yield* downloadLog(orgLog);
  if (!orgLog) return yield* fs.showTextDocument(savedLog.uri).pipe(Effect.asVoid);

  /* The file can disappear between listing its metadata and opening it. */
  if (!(yield* fs.isFile(savedLog.uri))) return yield* downloadLog(orgLog);
  return yield* fs.showTextDocument(savedLog.uri).pipe(
    Effect.asVoid,
    Effect.catchTag('FsServiceError', () => downloadLog(orgLog))
  );
});
