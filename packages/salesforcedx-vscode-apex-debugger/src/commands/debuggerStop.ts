/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import { SalesforceId } from '@salesforce/effect-schemas/branded';
import { SF_CONFIG_ISV_DEBUGGER_SID, SF_CONFIG_ISV_DEBUGGER_URL } from '@salesforce/salesforcedx-apex-debugger';
import { layer as sfCoreLayer, query, Sessions, update } from '@salesforce/sf-core/node';

import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { nls } from '../messages';
import { type ProgressAndSuccessCommandKey } from '../utils/notificationMode';

/**
 * Raised when the `ApexDebuggerSession` tooling query fails. Previously the executor swallowed this in a
 * bare `catch {}`; now it flows to ErrorHandlerService for user-facing rendering.
 */
class DebuggerSessionQueryError extends Schema.TaggedError<DebuggerSessionQueryError>()('DebuggerSessionQueryError', {
  message: Schema.String
}) {}

/**
 * Raised when the `ApexDebuggerSession` Status='Detach' tooling update fails.
 * @ExportTaggedError
 */
export class DebuggerSessionUpdateError extends Schema.TaggedError<DebuggerSessionUpdateError>()(
  'DebuggerSessionUpdateError',
  {
    message: Schema.String
  }
) {}

/**
 * Effect command for `sf.debugger.stop`: find the active Apex Debugger session and detach it.
 *
 * Queries the tooling API for the one active `ApexDebuggerSession`; if present, updates its Status to
 * `Detach` and shows a success toast, otherwise reports that no session was found. The query is
 * `FROM ApexDebuggerSession`, so any returned Id is an ApexDebuggerSession id by construction — no prefix
 * check needed. A single progress notification wraps the whole command; query/update failures surface as
 * tagged errors (rendered by ErrorHandlerService) rather than being swallowed.
 */
const COMMAND: ProgressAndSuccessCommandKey = 'SFDX: Stop Apex Debugger Session';

const SessionRow = Schema.Struct({ Id: Schema.String });
const IsvSessionRow = Schema.Struct({ Id: SalesforceId });
const SESSION_SOQL = "SELECT Id FROM ApexDebuggerSession WHERE Status = 'Active' LIMIT 1";

const queryError = (e: unknown) => new DebuggerSessionQueryError({ message: getMessageFromError(e) });
const updateError = (e: unknown) => new DebuggerSessionUpdateError({ message: getMessageFromError(e) });

const stopIsvDebuggerSession = Effect.fn('stopIsvDebuggerSession')(
  function* (accessToken: string, isvUrl: string) {
    const instanceUrl = yield* Effect.try({ try: () => new URL(isvUrl), catch: queryError });
    const session = yield* Sessions.use(sessions => sessions.sessionFromAccessToken({ instanceUrl, accessToken })).pipe(
      Effect.mapError(queryError)
    );
    const activeSession = yield* query(session, { soql: SESSION_SOQL, tooling: true, schema: IsvSessionRow }).pipe(
      Effect.flatMap(({ records }) => Stream.runHead(records)),
      Effect.mapError(queryError)
    );
    return yield* Option.match(activeSession, {
      onNone: () => Effect.succeed(false),
      onSome: ({ Id }) =>
        update(session, {
          sObject: 'ApexDebuggerSession',
          recordId: Id,
          tooling: true,
          fields: { Status: 'Detach' }
        }).pipe(Effect.mapError(updateError), Effect.as(true))
    });
  },
  Effect.scoped,
  // The ISV command branch owns the SDK layer and token session for one invocation.
  // @effect-diagnostics-next-line strictEffectProvide:off
  Effect.provide(sfCoreLayer)
);

export const debuggerStop = Effect.fn('debuggerStop')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;

  // Precondition: getSfProject sets the sf:project_opened context and fails with a typed
  // FailedToResolveSfProjectError (rendered by ErrorHandlerService) when there's no project.
  yield* api.v2.services.ProjectService.use(service => service.getSfProject());

  // ISV Debugger projects authenticate via org-isv-debugger-sid/url stored in project-local config,
  // not a target-org — getConnection() would fail with NoTargetOrgConfiguredError for these projects.
  const configAggregator = yield* api.v2.services.ConfigService.use(service => service.getConfigAggregator());
  const isvSid = configAggregator.getPropertyValue<string>(SF_CONFIG_ISV_DEBUGGER_SID);
  const isvUrl = configAggregator.getPropertyValue<string>(SF_CONFIG_ISV_DEBUGGER_URL);

  const stopSession =
    isvSid && isvUrl
      ? stopIsvDebuggerSession(isvSid, isvUrl)
      : Effect.gen(function* () {
          const conn = yield* api.v2.services.ConnectionService.use(service => service.getConnection());
          const activeSession = yield* api.v2.services.QueryService.use(service =>
            service.query({ soql: SESSION_SOQL, tooling: true }, SessionRow)
          ).pipe(
            Effect.flatMap(({ records }) => Stream.runHead(records)),
            Effect.mapError(queryError)
          );
          return yield* Option.match(activeSession, {
            onNone: () => Effect.succeed(false),
            onSome: ({ Id }) =>
              Effect.tryPromise({
                try: () => conn.tooling.sobject('ApexDebuggerSession').update({ Id, Status: 'Detach' }),
                catch: updateError
              }).pipe(Effect.as(true))
          });
        });

  yield* Effect.all({
    progressLocation: notificationMode.getProgressLocation(COMMAND),
    promptService: api.v2.services.PromptService
  }).pipe(
    Effect.flatMap(({ progressLocation, promptService }) =>
      stopSession.pipe(
        Effect.tap(stopped =>
          notificationMode.showSuccessNotification(
            COMMAND,
            nls.localize(stopped ? 'debugger_stop_success_text' : 'debugger_stop_none_found_text'),
            false
          )
        ),
        promptService.withProgress(nls.localize('debugger_stop_text'), progressLocation)
      )
    )
  );
});
