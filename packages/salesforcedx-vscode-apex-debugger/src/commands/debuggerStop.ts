/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import { SalesforceId } from '@salesforce/effect-schemas/branded';
import { SF_CONFIG_ISV_DEBUGGER_SID, SF_CONFIG_ISV_DEBUGGER_URL } from '@salesforce/salesforcedx-apex-debugger';
import { query, Sessions, update } from '@salesforce/sf-core';

import * as Array from 'effect/Array';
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
const SESSION_SOQL = "SELECT Id FROM ApexDebuggerSession WHERE Status = 'Active' LIMIT 1";
const APEX_DEBUGGER_SESSION = 'ApexDebuggerSession';

const queryError = (e: unknown) => new DebuggerSessionQueryError({ message: getMessageFromError(e) });
const updateError = (e: unknown) => new DebuggerSessionUpdateError({ message: getMessageFromError(e) });

const detachIsvSession = Effect.fn('detachIsvSession')(function* (accessToken: string, instanceUrl: string) {
  const session = yield* Effect.try(() => new URL(instanceUrl)).pipe(
    Effect.flatMap(url => Sessions.use(sessions => sessions.sessionFromAccessToken({ instanceUrl: url, accessToken }))),
    Effect.mapError(queryError)
  );
  const record = yield* query(session, {
    soql: SESSION_SOQL,
    tooling: true,
    schema: Schema.Struct({ Id: SalesforceId })
  }).pipe(
    Effect.flatMap(result => Stream.runHead(result.records)),
    Effect.mapError(queryError)
  );
  return yield* Option.match(record, {
    onNone: () => Effect.succeed(false as const),
    onSome: ({ Id }) =>
      update(session, {
        sObject: APEX_DEBUGGER_SESSION,
        tooling: true,
        recordId: Id,
        fields: { Status: 'Detach' }
      }).pipe(Effect.mapError(updateError), Effect.as(true as const))
  });
}, Effect.scoped);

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

  // QueryService resolves configured orgs, not sessions supplied by ISV Debugger configuration.
  const detach = Effect.gen(function* () {
    if (isvSid && isvUrl) {
      return yield* detachIsvSession(isvSid, isvUrl);
    }
    const conn = yield* api.v2.services.ConnectionService.use(service => service.getConnection());
    const queryService = yield* api.v2.services.QueryService;
    const records = yield* queryService.query({ soql: SESSION_SOQL, tooling: true }, SessionRow).pipe(
      Effect.flatMap(result => Stream.runCollect(result.records)),
      Effect.mapError(queryError)
    );
    return yield* Option.match(Array.head(records), {
      onNone: () => Effect.succeed(false as const),
      onSome: ({ Id }) =>
        Effect.tryPromise({
          try: () => conn.tooling.sobject(APEX_DEBUGGER_SESSION).update({ Id, Status: 'Detach' }),
          catch: updateError
        }).pipe(Effect.as(true as const))
    });
  });

  yield* Effect.all({
    progressLocation: notificationMode.getProgressLocation(COMMAND),
    promptService: api.v2.services.PromptService
  }).pipe(
    Effect.flatMap(({ progressLocation, promptService }) =>
      detach.pipe(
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
