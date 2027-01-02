/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { DefaultOrgInfo, TraceFlagItem } from '@salesforce/vscode-services/v2';
import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Match from 'effect/Match';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import {
  changeDebugLevelCommand,
  extendCurrentUserTraceCommand,
  openTraceFlagsCommand,
  startCurrentUserTraceCommand
} from '../../commands/traceflags/traceflagsCommands';
import { APEX_LOG_SETTINGS_SECTION } from '../../constants';
import { nls } from '../../messages';
import { findActiveUserTrace, sameTraceTarget } from '../../traceFlags/currentUserTrace';
import { readDefaultDurationMinutes } from '../../traceFlags/traceFlagJsonSync';

const traceAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal('start') }),
  Schema.Struct({ action: Schema.Literal('manage') }),
  Schema.Struct({ action: Schema.Literal('extend'), traceFlagId: Schema.String }),
  Schema.Struct({ action: Schema.Literal('changeLevel'), traceFlagId: Schema.String })
]);

export const tracePanelMessage = Schema.Struct({
  type: Schema.Literal('trace'),
  target: Schema.String,
  request: traceAction
});

type TraceSnapshot = {
  readonly target: DefaultOrgInfo;
  readonly available: boolean;
  readonly flag?: TraceFlagItem;
  readonly error?: string;
};

const traceTargetKey = ({ orgId, userId }: DefaultOrgInfo) => `${orgId ?? ''}:${userId ?? ''}`;

export const makePanelTracing = Effect.fn('ApexLog.makePanelTracing')(function* (
  view: vscode.WebviewView,
  visibility: Stream.Stream<boolean>
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const targetOrg = yield* api.v2.services.TargetOrgRef;
  const traceFlags = yield* api.v2.services.TraceFlagService;
  const settingsChanges = yield* api.v2.services.SettingsChangePubSub;
  const traceSnapshot = yield* SubscriptionRef.make<TraceSnapshot>({ target: {}, available: false });
  const traceRefresh = yield* Queue.sliding<void>(1);
  const traceRequests = yield* Queue.dropping<typeof tracePanelMessage.Type>(1);

  const publishTrace = Effect.fn('ApexLog.panel.publishTrace')(function* (data: TraceSnapshot) {
    if (!view.visible || !sameTraceTarget(data.target, yield* SubscriptionRef.get(targetOrg))) return;
    const now = yield* Clock.currentTimeMillis;
    const expiration = data.flag?.expirationDate.getTime();
    const flag =
      data.flag && isNotUndefined(expiration) && expiration > now
        ? { id: data.flag.id, expiration, debugLevel: data.flag.debugLevelName }
        : undefined;
    const minutes = data.available
      ? yield* readDefaultDurationMinutes().pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    const durationHint = isUndefined(minutes)
      ? undefined
      : minutes === 1
        ? nls.localize(flag ? 'log_panel_trace_extend_minute' : 'log_panel_trace_start_minute')
        : nls.localize(flag ? 'log_panel_trace_extend_minutes' : 'log_panel_trace_start_minutes', String(minutes));
    yield* Effect.promise(() =>
      view.webview.postMessage({
        type: 'trace',
        target: traceTargetKey(data.target),
        available: data.available,
        flag,
        durationHint,
        error: data.error
      })
    );
  });

  const traceTargets = SubscriptionRef.changes(targetOrg).pipe(Stream.changesWith(sameTraceTarget));
  const observeTrace = traceTargets.pipe(
    Stream.switchMap(target =>
      pipe(
        traceSnapshot,
        SubscriptionRef.set<TraceSnapshot>({ target, available: false }),
        Effect.as(
          visibility.pipe(
            Stream.switchMap(visible => {
              const { orgId, userId } = target;
              if (!visible || !orgId || !userId) return Stream.empty;
              const read = traceFlags.getTraceFlags().pipe(
                Effect.flatMap(flags => findActiveUserTrace(flags, userId)),
                Effect.match({
                  onSuccess: flag => ({ target, available: true, flag }),
                  onFailure: () => ({ target, available: false, error: nls.localize('log_panel_trace_unavailable') })
                }),
                Effect.flatMap(data => SubscriptionRef.set(traceSnapshot, data))
              );
              return Stream.merge(
                Stream.fromQueue(traceRefresh),
                Stream.fromPubSub(traceFlags.traceFlagsChanged).pipe(Stream.as(undefined))
              ).pipe(
                Stream.prepend([undefined]),
                Stream.mapEffect(() => read)
              );
            })
          )
        ),
        Stream.unwrap
      )
    ),
    Stream.runDrain
  );

  const onTraceAction = traceTargets.pipe(
    Stream.switchMap(target =>
      Stream.fromQueue(traceRequests).pipe(
        Stream.mapEffect(({ target: requestedTarget, request }) =>
          Effect.gen(function* () {
            const data = yield* SubscriptionRef.get(traceSnapshot);
            if (
              !view.visible ||
              !data.available ||
              !sameTraceTarget(target, data.target) ||
              requestedTarget !== traceTargetKey(target)
            )
              return;
            yield* Match.value(request).pipe(
              Match.when({ action: 'start' }, () => startCurrentUserTraceCommand()),
              Match.when({ action: 'manage' }, () => openTraceFlagsCommand()),
              Match.when({ action: 'extend' }, ({ traceFlagId }) => extendCurrentUserTraceCommand(traceFlagId)),
              Match.when({ action: 'changeLevel' }, ({ traceFlagId }) =>
                changeDebugLevelCommand(traceFlagId, { currentUserOnly: true })
              ),
              Match.exhaustive,
              Effect.catchTag('UserCancellationError', () => Effect.void),
              Effect.catch(error =>
                Effect.promise(() =>
                  vscode.window.showErrorMessage(nls.localize('log_panel_trace_failed', error.message))
                ).pipe(Effect.asVoid)
              ),
              Effect.ensuring(Queue.offer(traceRefresh, undefined))
            );
          }).pipe(Effect.ensuring(Effect.promise(() => view.webview.postMessage({ type: 'trace-complete' }))))
        )
      )
    ),
    Stream.runDrain
  );

  const publishUpdates = SubscriptionRef.changes(traceSnapshot).pipe(
    Stream.switchMap(data => {
      const expiration = data.flag?.expirationDate.getTime();
      return Stream.fromEffect(publishTrace(data)).pipe(
        Stream.concat(
          isNotUndefined(expiration)
            ? Stream.fromEffect(
                Clock.currentTimeMillis.pipe(
                  Effect.flatMap(now => Effect.sleep(Duration.millis(Math.max(0, expiration - now)))),
                  Effect.andThen(publishTrace(data))
                )
              )
            : Stream.empty
        )
      );
    }),
    Stream.runDrain
  );

  const publishCurrent = SubscriptionRef.get(traceSnapshot).pipe(Effect.flatMap(publishTrace));
  const updateDurationHint = Stream.fromPubSub(settingsChanges).pipe(
    Stream.filter(event => event.affectsConfiguration(`${APEX_LOG_SETTINGS_SECTION}.traceFlagsDefaultDurationMinutes`)),
    Stream.runForEach(() => publishCurrent)
  );

  return {
    run: Effect.all([observeTrace, onTraceAction, publishUpdates, updateDurationHint], { concurrency: 'unbounded' }),
    publish: publishCurrent,
    refresh: () => Queue.offerUnsafe(traceRefresh, undefined),
    handle: (message: typeof tracePanelMessage.Type) => Queue.offer(traceRequests, message)
  };
});
