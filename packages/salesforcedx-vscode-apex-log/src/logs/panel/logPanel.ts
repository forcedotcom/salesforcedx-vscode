/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService, getExtensionScope } from '@salesforce/effect-ext-utils';
import type { ApexLogListItem, DefaultOrgInfo } from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isTagged } from 'effect/Predicate';
import * as Queue from 'effect/Queue';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { nls } from '../../messages';
import { getRuntime } from '../../services/runtime';
import { formatLogSize, logOperation, mergeLogs, openLog } from '../logEntries';
import { getDebugLogsDir, listSavedLogs, type SavedLog } from '../logStorage';
import { logPanelHtml } from './logPanelHtml';
import { makePanelTracing, tracePanelMessage } from './logPanelTracing';

const APEX_LOG_VIEW_ID = 'salesforce.apexDebugLogs';
const REFRESH_COMMAND = 'sf.apex.log.refresh';
const LIVE_UPDATES_KEY = 'apexLog.panel.liveUpdates';
type LogPanelSnapshot = {
  listening: boolean;
  loading: boolean;
  status: string;
  rows: {
    key: string;
    time: number | null;
    operation: string;
    user: string;
    result: string;
    availability: string;
    size: string;
  }[];
};

const LIVE_INTERVAL = '2 seconds';

const panelMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal('ready') }),
  Schema.Struct({ type: Schema.Literal('listen'), enabled: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal('open'), key: Schema.String }),
  tracePanelMessage
]);

type Snapshot = {
  readonly saved: readonly SavedLog[];
  readonly org: readonly ApexLogListItem[];
  readonly target: DefaultOrgInfo;
  readonly savedError: string;
  readonly orgError: string;
  readonly loading: boolean;
};

const emptySnapshot: Snapshot = { saved: [], org: [], target: {}, savedError: '', orgError: '', loading: true };
const sameOrg = (left: DefaultOrgInfo, right: DefaultOrgInfo) =>
  left.orgId === right.orgId && left.username?.toLowerCase() === right.username?.toLowerCase();
const mergeSnapshot = (snapshot: Snapshot) => mergeLogs(snapshot.saved, snapshot.org);

export const runPanel = Effect.fn('ApexLog.runPanel')(function* (
  view: vscode.WebviewView,
  context: vscode.ExtensionContext,
  onRefresh: vscode.Event<void>
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const targetOrg = yield* api.v2.services.TargetOrgRef;
  const snapshot = yield* SubscriptionRef.make(emptySnapshot);
  const controls = yield* SubscriptionRef.make({
    visible: view.visible,
    listening: context.workspaceState.get(LIVE_UPDATES_KEY, true)
  });

  const visibilityChanges = SubscriptionRef.changes(controls).pipe(
    Stream.map(control => control.visible),
    Stream.changes
  );
  const tracing = yield* makePanelTracing(view, visibilityChanges);
  const fullRefresh = yield* Queue.sliding<void>(1);
  const savedRefresh = yield* Queue.sliding<void>(1);
  const inputs = yield* Queue.unbounded<unknown>();
  const openRequests = yield* Queue.sliding<string>(1);
  const visibility = yield* Queue.sliding<boolean>(1);
  const disposed = yield* Deferred.make<void>();
  const media = vscode.Uri.joinPath(context.extensionUri, 'resources', 'logPanel');
  const bundle = vscode.Uri.joinPath(context.extensionUri, 'dist', 'logPanel');

  yield* Effect.acquireRelease(
    Effect.sync(() => [
      onRefresh(() => {
        Queue.offerUnsafe(fullRefresh, undefined);
        tracing.refresh();
      }),
      view.onDidChangeVisibility(() => Queue.offerUnsafe(visibility, view.visible)),
      view.onDidDispose(() => Deferred.doneUnsafe(disposed, Effect.void)),
      view.webview.onDidReceiveMessage((message: unknown) => Queue.offerUnsafe(inputs, message))
    ]),
    subscriptions => Effect.sync(() => subscriptions.forEach(subscription => subscription.dispose()))
  );

  /* Keep saved logs current when Live updates is off. */
  const logFolder = yield* getDebugLogsDir().pipe(Effect.option);
  if (Option.isSome(logFolder)) {
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const base = vscode.workspace.workspaceFolders?.[0]?.uri;
        const folder = logFolder.value;
        const pattern = base
          ? new vscode.RelativePattern(base, '.sfdx/tools/debug/logs/**/*.log')
          : new vscode.RelativePattern(folder, '**/*.log');
        const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, true, false);
        return [
          watcher,
          watcher.onDidCreate(() => Queue.offerUnsafe(savedRefresh, undefined)),
          watcher.onDidDelete(() => Queue.offerUnsafe(savedRefresh, undefined))
        ];
      }),
      subscriptions => Effect.sync(() => subscriptions.forEach(subscription => subscription.dispose()))
    );
  }

  /* The table needs only metadata until the user opens a log. */
  const publish = Effect.fn('ApexLog.panel.publish')(function* (data: Snapshot) {
    if (!view.visible) return;
    const { listening } = yield* SubscriptionRef.get(controls);
    const message: LogPanelSnapshot = {
      listening,
      loading: data.loading,
      status: [data.orgError, data.savedError].filter(Boolean).join(' · '),
      rows: mergeSnapshot(data).map(entry => ({
        key: entry.key,
        time: Number.isFinite(entry.time) ? entry.time : null,
        operation: logOperation(entry),
        user: entry.orgLog?.LogUser?.Name ?? '',
        result: entry.orgLog?.Status ?? '',
        availability: nls.localize(entry.savedLog ? 'log_get_saved' : 'log_panel_in_org'),
        size: entry.orgLog ? formatLogSize(entry.orgLog.LogLength) : ''
      }))
    };
    yield* Effect.promise(() => view.webview.postMessage(message));
  });

  const refreshSaved = listSavedLogs().pipe(
    Effect.matchEffect({
      onSuccess: saved => SubscriptionRef.update(snapshot, current => ({ ...current, saved, savedError: '' })),
      onFailure: () =>
        SubscriptionRef.update(snapshot, current => ({
          ...current,
          savedError: nls.localize('log_get_saved_unavailable')
        }))
    })
  );

  const refreshOrg = (connected: boolean) =>
    connected
      ? api.v2.services.ApexLogService.use(service => service.listLogs()).pipe(
          Effect.matchEffect({
            onSuccess: org => SubscriptionRef.update(snapshot, current => ({ ...current, org, orgError: '' })),
            onFailure: error =>
              SubscriptionRef.update(snapshot, current => ({
                ...current,
                orgError: isTagged('NoTargetOrgConfiguredError')(error)
                  ? nls.localize('log_get_no_org')
                  : nls.localize('log_get_org_unavailable')
              }))
          })
        )
      : SubscriptionRef.update(snapshot, current => ({ ...current, orgError: nls.localize('log_get_no_org') }));

  const orgChanges = SubscriptionRef.changes(targetOrg).pipe(Stream.changesWith(sameOrg));
  const queries = orgChanges.pipe(
    Stream.switchMap(target =>
      Stream.unwrap(
        Effect.gen(function* () {
          /* Clear the previous org's rows while the new list loads. */
          yield* SubscriptionRef.update(snapshot, current => ({ ...current, target, org: [], orgError: '' }));
          yield* Queue.offer(fullRefresh, undefined);
          return visibilityChanges.pipe(
            Stream.switchMap(visible => {
              /* Avoid spending org API calls while the panel is hidden. */
              if (!visible) return Stream.empty;
              const connected = Boolean(target.orgId);
              const regularPoll = connected
                ? SubscriptionRef.changes(controls).pipe(
                    Stream.map(control => control.listening),
                    Stream.changes,
                    Stream.switchMap(listening =>
                      listening ? Stream.fromSchedule(Schedule.spaced(LIVE_INTERVAL)) : Stream.empty
                    ),
                    Stream.as(
                      SubscriptionRef.get(controls).pipe(
                        Effect.flatMap(control => (control.listening ? refreshOrg(true) : Effect.void))
                      )
                    )
                  )
                : Stream.empty;
              const manual = Stream.fromQueue(fullRefresh).pipe(
                Stream.as(
                  Effect.all([refreshSaved, refreshOrg(connected)], { concurrency: 2 }).pipe(
                    Effect.andThen(SubscriptionRef.update(snapshot, current => ({ ...current, loading: false })))
                  )
                )
              );
              const files = Stream.fromQueue(savedRefresh).pipe(Stream.debounce('150 millis'), Stream.as(refreshSaved));
              return manual.pipe(
                Stream.merge(files),
                Stream.merge(regularPoll),
                Stream.mapEffect(effect => effect)
              );
            })
          );
        })
      )
    ),
    Stream.runDrain
  );

  const onInput = Stream.fromQueue(inputs).pipe(
    Stream.filterMap(Schema.decodeUnknownResult(panelMessage)),
    Stream.runForEach(
      Match.type<Schema.Schema.Type<typeof panelMessage>>().pipe(
        Match.discriminator('type')('ready', () =>
          SubscriptionRef.get(snapshot).pipe(Effect.flatMap(publish), Effect.andThen(tracing.publish))
        ),
        Match.discriminator('type')('listen', ({ enabled }) =>
          SubscriptionRef.update(controls, current => ({ ...current, listening: enabled })).pipe(
            Effect.andThen(SubscriptionRef.get(snapshot)),
            Effect.flatMap(publish),
            Effect.andThen(Effect.promise(() => context.workspaceState.update(LIVE_UPDATES_KEY, enabled)))
          )
        ),
        Match.discriminator('type')('open', ({ key }) => Queue.offer(openRequests, key)),
        Match.discriminator('type')('trace', tracing.handle),
        Match.exhaustive
      )
    )
  );

  const onOpen = orgChanges.pipe(
    Stream.switchMap(target =>
      Stream.fromQueue(openRequests).pipe(
        Stream.mapEffect(key =>
          Effect.gen(function* () {
            if (!view.visible) return;
            const data = yield* SubscriptionRef.get(snapshot);
            if (!sameOrg(target, data.target)) return;
            const entry = mergeSnapshot(data).find(log => log.key === key);
            if (!entry) return;
            yield* openLog(entry).pipe(
              Effect.andThen(Queue.offer(savedRefresh, undefined)),
              Effect.catch(error =>
                Effect.logWarning('Could not open Apex debug log', error).pipe(
                  Effect.andThen(
                    Effect.promise(() => vscode.window.showErrorMessage(nls.localize('log_panel_open_failed')))
                  )
                )
              )
            );
          })
        )
      )
    ),
    Stream.runDrain
  );

  yield* Effect.sync(() => {
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [media, bundle]
    };
    view.webview.html = logPanelHtml(view.webview, media, vscode.Uri.joinPath(bundle, 'panel.js'));
  });

  yield* pipe(
    disposed,
    Deferred.await,
    Effect.raceFirst(
      Effect.all(
        [
          queries,
          onInput,
          onOpen,
          tracing.run,
          SubscriptionRef.changes(snapshot).pipe(Stream.runForEach(publish)),
          Stream.fromQueue(visibility).pipe(
            Stream.runForEach(visible =>
              SubscriptionRef.update(controls, current => ({ ...current, visible })).pipe(
                Effect.andThen(visible ? Queue.offer(fullRefresh, undefined) : Effect.void)
              )
            )
          )
        ],
        { concurrency: 'unbounded' }
      )
    )
  );
}, Effect.scoped);

export const registerLogPanel = Effect.fn('ApexLog.registerLogPanel')(function* (context: vscode.ExtensionContext) {
  const scope = yield* getExtensionScope();
  const refresh = new vscode.EventEmitter<void>();
  context.subscriptions.push(
    refresh,
    vscode.commands.registerCommand(REFRESH_COMMAND, () => refresh.fire()),
    vscode.window.registerWebviewViewProvider(APEX_LOG_VIEW_ID, {
      resolveWebviewView: view =>
        getRuntime().runPromise(Effect.forkIn(runPanel(view, context, refresh.event), scope).pipe(Effect.asVoid))
    })
  );
});

export const logViewCommand = Effect.fn('ApexLog.Command.logView')(() =>
  Effect.promise(() => vscode.commands.executeCommand(`${APEX_LOG_VIEW_ID}.focus`)).pipe(Effect.asVoid)
);
