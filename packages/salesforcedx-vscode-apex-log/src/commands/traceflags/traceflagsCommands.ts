/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { type CreateDebugLevelPayload, type DebugLevelItem, type TraceFlagItem } from '@salesforce/vscode-services/v2';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Record from 'effect/Record';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { nls } from '../../messages';
import { messages } from '../../messages/i18n';
import { findActiveUserTrace, sameTraceTarget } from '../../traceFlags/currentUserTrace';
import { isTraceFlagActive } from '../../traceFlags/traceFlagActive';
import {
  LOG_LEVELS,
  pickDebugLevel,
  pickDebugLevelToRemove,
  pickLogLevel,
  pickOrgUser,
  pickTraceFlag,
  readDefaultDurationMinutes,
  refreshTraceFlagsView,
  sanitizeDeveloperName
} from '../../traceFlags/traceFlagJsonSync';
import { createTraceFlagsUri } from '../../traceFlags/traceFlagsContentProvider';
import { type SuccessOnlyCommandKey } from '../../utils/notificationMode';

const noOrgWarning = () => Effect.promise(() => vscode.window.showWarningMessage(nls.localize('trace_flags_no_org')));
const EDIT_DEBUG_LEVEL_COMMAND: SuccessOnlyCommandKey = messages.edit_debug_level_text;
const developerConsoleLevel: CreateDebugLevelPayload = {
  DeveloperName: 'SFDC_DevConsole',
  MasterLabel: 'SFDC_DevConsole',
  ApexCode: 'FINEST',
  ApexProfiling: 'INFO',
  Callout: 'INFO',
  DataAccess: 'INFO',
  Database: 'INFO',
  Nba: 'INFO',
  System: 'DEBUG',
  Validation: 'INFO',
  Visualforce: 'FINER',
  Wave: 'INFO',
  Workflow: 'INFO'
};

/** Resolves { api, orgId, userId? }. Shows warning and returns None when org (or userId if required) is missing. */
const requireOrgContext = Effect.fn('ApexLog.requireOrgContext')(function* (opts?: { requireUserId?: boolean }) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const ref = yield* api.v2.services.TargetOrgRef;
  const { orgId, userId } = yield* SubscriptionRef.get(ref);
  if (!(orgId && (!opts?.requireUserId || userId))) {
    yield* noOrgWarning();
    return Option.none();
  }
  return Option.some({ api, orgId, userId });
});

/** Open trace flags JSON for the current target org (virtual doc, read-only). */
export const openTraceFlagsCommand = Effect.fn('ApexLog.Command.openTraceFlags')(function* () {
  const ctx = yield* requireOrgContext();
  if (Option.isNone(ctx)) return;
  const { api, orgId } = ctx.value;
  const uri = createTraceFlagsUri(orgId);
  yield* api.v2.services.FsService.use(service => service.showTextDocument(uri));
});

/** Pick an existing level, or let the trace service choose when the org has none. */
const pickDebugLevelIdOrDefault = Effect.fn('ApexLog.pickDebugLevelIdOrDefault')(function* (
  debugLevels: readonly DebugLevelItem[]
) {
  return debugLevels.length === 0 ? undefined : yield* pickDebugLevel(debugLevels);
});

/** Create/extends trace flag for current user using defaultDurationMinutes from config, refreshes virtual doc. */
export const createTraceFlagForCurrentUserCommand = Effect.fn('ApexLog.Command.createTraceFlagForCurrentUser')(
  function* () {
    const ctx = yield* requireOrgContext({ requireUserId: true });
    if (Option.isNone(ctx)) return;
    const { api, orgId, userId } = ctx.value;
    const traceFlagService = yield* api.v2.services.TraceFlagService;
    const debugLevelId = yield* traceFlagService.getDebugLevels().pipe(Effect.flatMap(pickDebugLevelIdOrDefault));
    const minutes = yield* readDefaultDurationMinutes();
    const targetOrg = yield* api.v2.services.TargetOrgRef;
    if (!sameTraceTarget({ orgId, userId }, yield* SubscriptionRef.get(targetOrg))) return;
    yield* traceFlagService.ensureTraceFlag(userId!, Duration.minutes(minutes), 'DEVELOPER_LOG', debugLevelId);
    yield* refreshTraceFlagsView(orgId);
  }
);

export const startCurrentUserTraceCommand = Effect.fn('ApexLog.Command.startCurrentUserTrace')(function* () {
  const ctx = yield* requireOrgContext({ requireUserId: true });
  if (Option.isNone(ctx)) return;
  const { api, orgId, userId } = ctx.value;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const readActive = () =>
    traceFlagService.getTraceFlags().pipe(Effect.flatMap(flags => findActiveUserTrace(flags, userId!)));
  if (yield* readActive()) return;

  const targetOrg = yield* api.v2.services.TargetOrgRef;
  const isSameTarget = SubscriptionRef.get(targetOrg).pipe(
    Effect.map(target => sameTraceTarget({ orgId, userId }, target))
  );
  const findDeveloperConsoleLevelId = () =>
    traceFlagService
      .getDebugLevels()
      .pipe(
        Effect.map(
          levels =>
            levels.find(
              level => level.developerName.toLowerCase() === developerConsoleLevel.DeveloperName.toLowerCase()
            )?.id
        )
      );
  const existingLevelId = yield* findDeveloperConsoleLevelId();
  if (!(yield* isSameTarget)) return;
  const levelId =
    existingLevelId ??
    (yield* traceFlagService.createDebugLevel(developerConsoleLevel).pipe(
      Effect.catchTag('DebugLevelCreateError', error =>
        Effect.gen(function* () {
          if (!(yield* isSameTarget)) return yield* error;
          // Another window may have created the profile after the lookup.
          const foundId = yield* findDeveloperConsoleLevelId().pipe(Effect.orElseSucceed(() => undefined));
          if (!foundId) return yield* error;
          return foundId;
        })
      )
    ));
  const minutes = yield* readDefaultDurationMinutes();
  if ((yield* readActive()) || !(yield* isSameTarget)) return;
  yield* traceFlagService.createTraceFlag(userId!, levelId, Duration.minutes(minutes));
  yield* refreshTraceFlagsView(orgId);
});

export const extendCurrentUserTraceCommand = Effect.fn('ApexLog.Command.extendCurrentUserTrace')(function* (
  traceFlagId: string
) {
  const ctx = yield* requireOrgContext({ requireUserId: true });
  if (Option.isNone(ctx)) return;
  const { api, orgId, userId } = ctx.value;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const flag = yield* traceFlagService
    .getTraceFlags()
    .pipe(Effect.flatMap(flags => findActiveUserTrace(flags, userId!)));
  if (flag?.id !== traceFlagId) return;
  const minutes = yield* readDefaultDurationMinutes();
  const targetOrg = yield* api.v2.services.TargetOrgRef;
  if (!sameTraceTarget({ orgId, userId }, yield* SubscriptionRef.get(targetOrg))) return;
  yield* traceFlagService.updateTraceFlag(flag.id, {
    expirationDate: DateTime.makeUnsafe(flag.expirationDate).pipe(
      DateTime.addDuration(Duration.minutes(minutes)),
      DateTime.toDateUtc
    )
  });
  yield* refreshTraceFlagsView(orgId);
});

/** Delete trace flag for current user, refresh virtual doc. */
export const deleteTraceFlagForCurrentUserCommand = Effect.fn('ApexLog.Command.deleteTraceFlagForCurrentUser')(
  function* () {
    const ctx = yield* requireOrgContext({ requireUserId: true });
    if (Option.isNone(ctx)) return;
    const { api, orgId, userId } = ctx.value;
    const notificationMode = yield* api.v2.services.NotificationModeService;
    const traceFlagService = yield* api.v2.services.TraceFlagService;
    const existing = yield* traceFlagService.getTraceFlagForUser(userId!);
    if (Option.isNone(existing)) {
      yield* notificationMode.showSuccessNotification(
        'SFDX: Remove Trace Flag for Current User',
        nls.localize('trace_flags_none_active')
      );
      return;
    }
    yield* traceFlagService.deleteTraceFlag(existing.value.id);
    yield* refreshTraceFlagsView(orgId);
    yield* notificationMode.showSuccessNotification(
      'SFDX: Remove Trace Flag for Current User',
      nls.localize('trace_flag_deleted')
    );
  }
);

/** Create trace flag for another org user (prompted via SOSL-powered picker), refresh virtual doc. */
export const createTraceFlagForUserCommand = Effect.fn('ApexLog.Command.createTraceFlagForUser')(function* () {
  const ctx = yield* requireOrgContext({ requireUserId: true });
  if (Option.isNone(ctx)) return;
  const { api, orgId, userId: currentUserId } = ctx.value;
  const promptService = yield* api.v2.services.PromptService;
  const picked = yield* pickOrgUser(currentUserId!);
  yield* Effect.annotateCurrentSpan('createTraceFlagForUser', { attributes: { userId: picked?.userId ?? 'none' } });
  const user = yield* promptService.considerUndefinedAsCancellation(picked);
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const debugLevelId = yield* traceFlagService.getDebugLevels().pipe(Effect.flatMap(pickDebugLevelIdOrDefault));
  const minutes = yield* readDefaultDurationMinutes();
  yield* traceFlagService.ensureTraceFlag(user.userId, Duration.minutes(minutes), 'USER_DEBUG', debugLevelId);
  yield* refreshTraceFlagsView(orgId);
});

const DEBUG_LEVEL_CATEGORIES = [
  { key: 'apexCode', field: 'ApexCode', label: 'Apex code', default: 'DEBUG' },
  { key: 'apexProfiling', field: 'ApexProfiling', label: 'Apex profiling', default: 'NONE' },
  { key: 'callout', field: 'Callout', label: 'Callout', default: 'NONE' },
  { key: 'database', field: 'Database', label: 'Database', default: 'INFO' },
  { key: 'nba', field: 'Nba', label: 'NBA', default: 'NONE' },
  { key: 'system', field: 'System', label: 'System', default: 'DEBUG' },
  { key: 'validation', field: 'Validation', label: 'Validation', default: 'NONE' },
  { key: 'visualforce', field: 'Visualforce', label: 'Visualforce', default: 'INFO' },
  { key: 'wave', field: 'Wave', label: 'Wave', default: 'NONE' },
  { key: 'workflow', field: 'Workflow', label: 'Workflow', default: 'NONE' }
] as const;

/** Edit one category on an existing, shared DebugLevel; prompts for a record when invoked from the palette. */
export const editDebugLevelCommand = Effect.fn('ApexLog.Command.editDebugLevel')(function* (debugLevelId?: string) {
  const ctx = yield* requireOrgContext();
  if (Option.isNone(ctx)) return;
  const { api, orgId } = ctx.value;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const debugLevels = yield* traceFlagService.getDebugLevels();
  if (isUndefined(debugLevelId) && debugLevels.length === 0) {
    yield* api.v2.services.NotificationModeService.use(service =>
      service.showSuccessNotification(EDIT_DEBUG_LEVEL_COMMAND, nls.localize('trace_flag_edit_debug_level_none'))
    );
    return;
  }
  const resolvedId = debugLevelId ?? (yield* pickDebugLevel(debugLevels));
  const debugLevel = debugLevels.find(level => level.id === resolvedId);
  if (isUndefined(debugLevel)) {
    yield* refreshTraceFlagsView(orgId);
    yield* Effect.sync(() => {
      void vscode.window.showErrorMessage(nls.localize('trace_flag_edit_debug_level_not_found', resolvedId));
    });
    return;
  }
  const promptService = yield* api.v2.services.PromptService;
  const title = nls.localize('trace_flag_edit_debug_level_shared', debugLevel.developerName);
  const category = yield* Effect.promise(() =>
    vscode.window.showQuickPick(
      DEBUG_LEVEL_CATEGORIES.map(cat => ({
        ...cat,
        description: debugLevel[cat.key]
      })),
      { title, placeHolder: nls.localize('trace_flag_edit_debug_level_category'), matchOnDescription: true }
    )
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));
  const currentValue = debugLevel[category.key];
  const picked = yield* Effect.promise(() =>
    vscode.window.showQuickPick(
      LOG_LEVELS.map(level => ({
        label: level,
        level,
        description: level === currentValue ? nls.localize('trace_flag_edit_debug_level_current') : undefined
      })),
      { title, placeHolder: nls.localize('trace_flag_create_log_level_pick', category.label) }
    )
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));
  if (picked.level === currentValue) return;
  yield* traceFlagService.updateDebugLevel(debugLevel.id, { [category.field]: picked.level }).pipe(
    Effect.ensuring(refreshTraceFlagsView(orgId)),
    Effect.tap(() =>
      api.v2.services.NotificationModeService.use(service =>
        service.showSuccessNotification(EDIT_DEBUG_LEVEL_COMMAND, nls.localize('trace_flag_edit_debug_level_success'))
      )
    ),
    Effect.catchTag('TraceFlagUpdateError', error =>
      Effect.sync(() => {
        void vscode.window.showErrorMessage(
          nls.localize('trace_flag_edit_debug_level_failed', error.message.trimEnd().replace(/\.+$/u, ''))
        );
      })
    )
  );
});

/** Create a new DebugLevel in the org via Tooling API, refresh virtual doc. */
export const createLogLevelCommand = Effect.fn('ApexLog.Command.createLogLevel')(function* () {
  const ctx = yield* requireOrgContext();
  if (Option.isNone(ctx)) return;
  const { api, orgId } = ctx.value;
  const promptService = yield* api.v2.services.PromptService;

  const masterLabel = yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt: nls.localize('trace_flag_create_log_level_master_label'),
      title: nls.localize('trace_flag_create_log_level_title')
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));

  const defaultDevName = sanitizeDeveloperName(masterLabel.trim());
  const developerName = yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt: nls.localize('trace_flag_create_log_level_developer_name'),
      value: defaultDevName,
      title: nls.localize('trace_flag_create_log_level_title')
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));

  const useDefaultsPick = yield* Effect.promise(() =>
    vscode.window.showQuickPick(
      [
        { label: nls.localize('trace_flag_create_log_level_use_defaults_yes'), value: true },
        { label: nls.localize('trace_flag_create_log_level_use_defaults_no'), value: false }
      ],
      {
        placeHolder: nls.localize('trace_flag_create_log_level_use_defaults'),
        title: nls.localize('trace_flag_create_log_level_title')
      }
    )
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));

  const levels = useDefaultsPick.value
    ? Record.fromIterableWith(DEBUG_LEVEL_CATEGORIES, category => [category.key, category.default])
    : yield* Effect.all(
        DEBUG_LEVEL_CATEGORIES.map(cat =>
          pickLogLevel(cat, cat.default).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation))
        ),
        { concurrency: 1 }
      ).pipe(Effect.map(picked => Record.fromEntries(DEBUG_LEVEL_CATEGORIES.map((c, i) => [c.key, picked[i]]))));

  const payload = {
    MasterLabel: masterLabel.trim(),
    DeveloperName: developerName.trim(),
    ApexCode: levels.apexCode ?? 'NONE',
    ApexProfiling: levels.apexProfiling ?? 'NONE',
    Callout: levels.callout ?? 'NONE',
    Database: levels.database ?? 'NONE',
    Nba: levels.nba ?? 'NONE',
    System: levels.system ?? 'NONE',
    Validation: levels.validation ?? 'NONE',
    Visualforce: levels.visualforce ?? 'NONE',
    Wave: levels.wave ?? 'NONE',
    Workflow: levels.workflow ?? 'NONE'
  };

  const traceFlagService = yield* api.v2.services.TraceFlagService;
  yield* traceFlagService.createDebugLevel(payload).pipe(
    Effect.flatMap(() => refreshTraceFlagsView(orgId)),
    Effect.catchTag('DebugLevelCreateError', () =>
      Effect.promise(() => vscode.window.showErrorMessage(nls.localize('trace_flag_create_log_level_failed')))
    )
  );
});

/** Resolve a trace flag id via QuickPick over the active subset of `flags`; shows an info message and returns undefined when none are active. */
const promptForActiveTraceFlagId = Effect.fn('ApexLog.promptForActiveTraceFlagId')(function* (
  flags: readonly TraceFlagItem[],
  command: SuccessOnlyCommandKey
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const active = flags.filter(isTraceFlagActive);
  if (active.length === 0) {
    yield* notificationMode.showSuccessNotification(command, nls.localize('trace_flags_none_active'));
    return undefined;
  }
  return yield* pickTraceFlag(active);
});

/** Delete trace flag by Id, refresh virtual doc. When no Id is provided (e.g. command palette), prompts via QuickPick. */
export const deleteTraceFlagForIdCommand = Effect.fn('ApexLog.Command.deleteTraceFlagForId')(function* (
  traceFlagId?: string
) {
  const ctx = yield* requireOrgContext();
  if (Option.isNone(ctx)) return;
  const { api, orgId } = ctx.value;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const resolvedId =
    traceFlagId ??
    (yield* promptForActiveTraceFlagId(yield* traceFlagService.getTraceFlags(), 'SFDX: Remove Trace Flag'));
  if (!resolvedId) return;
  yield* traceFlagService.deleteTraceFlag(resolvedId);
  yield* refreshTraceFlagsView(orgId);
  yield* notificationMode.showSuccessNotification('SFDX: Remove Trace Flag', nls.localize('trace_flag_deleted'));
});

/** Change trace flag debug level via QuickPick, refresh virtual doc. */
export const changeDebugLevelCommand = Effect.fn('ApexLog.Command.changeDebugLevel')(function* (
  traceFlagId: string,
  options?: { readonly currentUserOnly: boolean }
) {
  if (!traceFlagId) return;
  const ctx = yield* requireOrgContext({ requireUserId: options?.currentUserOnly });
  if (Option.isNone(ctx)) return;
  const { api, orgId, userId } = ctx.value;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const debugLevelId = yield* traceFlagService.getDebugLevels().pipe(Effect.flatMap(pickDebugLevel));
  if (options?.currentUserOnly) {
    const flag = yield* traceFlagService
      .getTraceFlags()
      .pipe(Effect.flatMap(flags => findActiveUserTrace(flags, userId!)));
    if (flag?.id !== traceFlagId || flag.debugLevelId === debugLevelId) return;
  }
  const targetOrg = yield* api.v2.services.TargetOrgRef;
  if (!sameTraceTarget({ orgId, userId }, yield* SubscriptionRef.get(targetOrg))) return;
  yield* traceFlagService.changeTraceFlagDebugLevel(traceFlagId, debugLevelId);
  yield* refreshTraceFlagsView(orgId);
});

/** Resolve a debug level id via QuickPick; shows an info message and returns undefined when none exist. */
const promptForDebugLevelId = Effect.fn('ApexLog.promptForDebugLevelId')(function* (
  levels: readonly DebugLevelItem[],
  command: SuccessOnlyCommandKey
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  if (levels.length === 0) {
    yield* notificationMode.showSuccessNotification(command, nls.localize('trace_flags_no_debug_levels'));
    return undefined;
  }
  return yield* pickDebugLevelToRemove(levels);
});

/** Delete debug level by Id via Tooling API, refresh virtual doc. When no Id is provided (e.g. command palette), prompts via QuickPick. */
export const deleteDebugLevelForIdCommand = Effect.fn('ApexLog.Command.deleteDebugLevelForId')(function* (
  debugLevelId?: string
) {
  const ctx = yield* requireOrgContext();
  if (Option.isNone(ctx)) return;
  const { api, orgId } = ctx.value;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const traceFlagService = yield* api.v2.services.TraceFlagService;
  const resolvedId =
    debugLevelId ??
    (yield* promptForDebugLevelId(yield* traceFlagService.getDebugLevels(), 'SFDX: Remove Debug Level'));
  if (!resolvedId) return;
  yield* traceFlagService.deleteDebugLevel(resolvedId);
  yield* refreshTraceFlagsView(orgId);
  yield* notificationMode.showSuccessNotification('SFDX: Remove Debug Level', nls.localize('debug_level_deleted'));
});
