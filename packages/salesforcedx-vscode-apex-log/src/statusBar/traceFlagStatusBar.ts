/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { escapeMarkdownText, ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { TraceFlagItem } from '@salesforce/vscode-services/v2';
import * as Array from 'effect/Array';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Order from 'effect/Order';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { nls } from '../messages';
import { type messages } from '../messages/i18n';
import { type LogCollectorState, LogCollectorStateRef, CurrentTraceFlags } from '../services/apexLogState';
import { isTraceFlagActive } from '../traceFlags/traceFlagActive';

const STATUS_BAR_ID = 'apex-trace-flag-status';
const STATUS_BAR_PRIORITY = 46;
const TOOLTIP_COMMANDS = {
  createForCurrentUser: 'sf.apex.traceFlags.createForCurrentUser',
  createForUser: 'sf.apex.traceFlags.createForUser',
  deleteForId: 'sf.apex.traceFlags.deleteForId',
  open: 'sf.apex.traceFlags.open',
  openFolder: 'sf.apex.log.openFolder'
};

const stopLink = (id: string) =>
  ` [${nls.localize('trace_flag_tooltip_stop')}](<command:${TOOLTIP_COMMANDS.deleteForId}?${encodeURIComponent(JSON.stringify([id]))}>)`;

const byName = Order.mapInput(Order.String, (r: TraceFlagItem) => r.tracedEntityName ?? r.tracedEntityId ?? '');

const byExpirationDesc = Order.mapInput(Order.flip(Order.Date), (r: TraceFlagItem) => r.expirationDate);

const toLogTypeKey = (r: TraceFlagItem): 'DEVELOPER_LOG' | 'USER_DEBUG' | 'CLASS_TRACING' | 'TRIGGERS' | 'OTHER' => {
  if (r.tracedEntityId?.startsWith('01q')) return 'TRIGGERS';
  const { logType } = r;
  return logType === 'DEVELOPER_LOG' || logType === 'USER_DEBUG' || logType === 'CLASS_TRACING' ? logType : 'OTHER';
};

const LOG_TYPE_ORDER: ('DEVELOPER_LOG' | 'USER_DEBUG' | 'CLASS_TRACING' | 'TRIGGERS' | 'OTHER')[] = [
  'DEVELOPER_LOG',
  'USER_DEBUG',
  'CLASS_TRACING',
  'TRIGGERS',
  'OTHER'
];

const LABEL_KEYS: Record<(typeof LOG_TYPE_ORDER)[number], keyof typeof messages> = {
  DEVELOPER_LOG: 'trace_flag_tooltip_developer_log',
  USER_DEBUG: 'trace_flag_tooltip_user_debug',
  CLASS_TRACING: 'trace_flag_tooltip_classes',
  TRIGGERS: 'trace_flag_tooltip_triggers',
  OTHER: 'trace_flag_tooltip_other'
};

export const createTraceFlagStatusBar = () =>
  Effect.gen(function* () {
    const currentTraceFlagsRef = yield* CurrentTraceFlags;
    const collectorRef = yield* LogCollectorStateRef;
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const statusBarItem = vscode.window.createStatusBarItem(
      STATUS_BAR_ID,
      vscode.StatusBarAlignment.Left,
      STATUS_BAR_PRIORITY
    );
    // these never change
    statusBarItem.name = 'Salesforce: Trace Flag';
    statusBarItem.command = TOOLTIP_COMMANDS.open;

    const targetOrgRef = yield* api.v2.services.TargetOrgRef;
    const traceFlagService = yield* api.v2.services.TraceFlagService;

    // reasons to update the status bar:
    yield* Effect.forkChild(
      Stream.mergeAll(
        [
          // because the org changed — re-query trace flags from the new org
          SubscriptionRef.changes(targetOrgRef).pipe(
            Stream.map(orgInfo => orgInfo.orgId),
            Stream.changes,
            Stream.tap(() =>
              api.v2.services.TraceFlagService.use(service => service.getTraceFlags()).pipe(
                Effect.catch(() => Effect.succeed([])),
                Effect.flatMap(flags => SubscriptionRef.set(currentTraceFlagsRef, flags))
              )
            ),
            Stream.as(undefined)
          ),
          // because TraceFlagService published (any extension mutated trace flags)
          Stream.fromPubSub(traceFlagService.traceFlagsChanged).pipe(
            Stream.tap(flags => SubscriptionRef.set(currentTraceFlagsRef, flags)),
            Stream.as(undefined)
          ),
          // because the trace flags changed
          SubscriptionRef.changes(currentTraceFlagsRef).pipe(Stream.as(undefined)),
          // because new logs were retrieved
          SubscriptionRef.changes(collectorRef).pipe(Stream.as(undefined)),
          // because a trace flag may have expired since the last render — re-eval live isTraceFlagActive
          // so the footer clears within a minute of expiry without a manual toggle or reload. Unlike the
          // cleanup scheduler (which hits the org), this is a cheap local re-render, so it is NOT gated on
          // window.state.active — the footer must clear at expiry even while the window is unfocused.
          Schedule.fixed(Duration.minutes(1)).pipe(Stream.fromSchedule, Stream.as(undefined))
        ],
        {
          concurrency: 'unbounded'
        }
      ).pipe(
        Stream.debounce(Duration.millis(300)),
        Stream.runForEach(() => refresh(statusBarItem))
      )
    );
    yield* api.v2.services.ConnectionService.use(service => service.getConnection()).pipe(
      Effect.catch(() => Effect.void)
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => statusBarItem.dispose()));
    yield* Effect.sleep(Duration.infinity);
  });

const refresh = Effect.fn('ApexLog.traceFlagStatusBar.refresh', { root: true, attributes: { telemetryIgnore: true } })(
  function* (statusBarItem: vscode.StatusBarItem) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const ref = yield* api.v2.services.TargetOrgRef;
    const { orgId, userId } = yield* SubscriptionRef.get(ref);
    if (!orgId || !userId) {
      return statusBarItem.hide();
    }
    const traceFlagsRef = yield* CurrentTraceFlags;
    const activeRecords = (yield* SubscriptionRef.get(traceFlagsRef))
      .filter(isTraceFlagActive)
      .toSorted(byExpirationDesc);

    const collectorRef = yield* LogCollectorStateRef;
    const collectorState = yield* SubscriptionRef.get(collectorRef);
    statusBarItem.tooltip = buildTooltip(activeRecords, collectorState, userId);
    statusBarItem.text = getStatusBarText(collectorState, selectCurrentUserFlag(activeRecords, userId));
    statusBarItem.show();
  }
);

const hasCurrentUserTraceFlag = (records: TraceFlagItem[], userId: string) =>
  records.some(r => r.logType === 'DEVELOPER_LOG' && r.tracedEntityId === userId);

/** Returns the first trace flag (any type) for the current user, or undefined if none is active. */
export const selectCurrentUserFlag = (records: TraceFlagItem[], userId: string): TraceFlagItem | undefined =>
  records.find(r => r.tracedEntityId === userId);

/** Build the tooltip for the status bar item */
export const buildTooltip = (
  activeRecords: TraceFlagItem[],
  collectorState: LogCollectorState,
  userId: string
): vscode.MarkdownString => {
  const byKey = LOG_TYPE_ORDER.reduce<Record<(typeof LOG_TYPE_ORDER)[number], TraceFlagItem[]>>(
    (acc, key) => ({
      ...acc,
      [key]: Array.sort(
        activeRecords.filter(r => toLogTypeKey(r) === key),
        byName
      )
    }),
    { DEVELOPER_LOG: [], USER_DEBUG: [], CLASS_TRACING: [], TRIGGERS: [], OTHER: [] }
  );
  const tooltip = new vscode.MarkdownString();
  tooltip.isTrusted = { enabledCommands: Object.values(TOOLTIP_COMMANDS) };
  if (!hasCurrentUserTraceFlag(activeRecords, userId)) {
    tooltip.appendMarkdown(
      `[${nls.localize('trace_flag_codelens_create')}](command:${TOOLTIP_COMMANDS.createForCurrentUser})\n\n---\n\n`
    );
  }
  const sections = LOG_TYPE_ORDER.map(key => ({ recs: byKey[key], labelKey: LABEL_KEYS[key] }));
  sections
    .filter(s => s.recs.length > 0)
    .forEach((s, i) => {
      if (i > 0) tooltip.appendMarkdown('\n---\n\n');
      tooltip.appendMarkdown(`**${nls.localize(s.labelKey)}**\n`);
      s.recs.forEach(r => {
        tooltip.appendMarkdown(
          `- ${escapeMarkdownText(r.tracedEntityName ?? r.tracedEntityId ?? r.id)}${stopLink(r.id)}\n`
        );
      });
    });
  if (collectorState.isCollecting && collectorState.collectedCount > 0) {
    tooltip.appendMarkdown(
      `\n\n---\n\n**${nls.localize('log_auto_collect_tooltip', String(collectorState.collectedCount))}**\n`
    );
    tooltip.appendMarkdown(
      `[${nls.localize('log_auto_collect_open_folder')}](command:${TOOLTIP_COMMANDS.openFolder})\n`
    );
  }
  tooltip.appendMarkdown(`\n\n---\n\n**${nls.localize('trace_flag_tooltip_users')}**\n`);
  tooltip.appendMarkdown(
    `[${nls.localize('trace_flag_tooltip_add_user')}](command:${TOOLTIP_COMMANDS.createForUser})\n`
  );
  tooltip.appendMarkdown(
    `\n---\n\n[${nls.localize('trace_flag_tooltip_full_details')}](command:${TOOLTIP_COMMANDS.open})`
  );
  return tooltip;
};

/** Get the text for the status bar item */
const getStatusBarText = (collectorState: LogCollectorState, traceFlag?: TraceFlagItem | undefined) => {
  if (!traceFlag) {
    return `$(debug-disconnect) ${nls.localize('trace_flag_inactive')}`;
  }
  const until = traceFlag.expirationDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });
  const collectIcon = collectorState.isCollecting && collectorState.collectedCount > 0 ? ' $(cloud-download)' : '';
  return `$(debug-alt) ${nls.localize('trace_flag_active', until)}${collectIcon}`;
};
