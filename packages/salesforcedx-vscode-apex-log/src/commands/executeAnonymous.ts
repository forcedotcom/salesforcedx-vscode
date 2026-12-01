/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { type EditorService } from 'salesforcedx-vscode-services';
import { ExecAnonCompileError } from '../errors/commandErrors';
import { saveExecResult } from '../logs/logStorage';
import { nls } from '../messages';
import { getRuntime } from '../services/runtime';
import { type ProgressAndSuccessCommandKey } from '../utils/notificationMode';

type EditorContext = Effect.Effect.Success<ReturnType<EditorService['getActiveEditorContext']>>;

const executeAnonymous = Effect.fn('ApexLog.ExecuteAnonymous.executeAnonymous')(function* (
  context: EditorContext,
  autoOpenLog: boolean
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.services.ExecuteAnonymousService.clearDiagnostics(context.documentUri);
  const { result, logBody, logId } = yield* api.services.ExecuteAnonymousService.executeAndRetrieveLog(context.text);
  // Compile error: skip log save, fail with a tagged error so the standard command error handler shows the notification
  if (!result.compiled) {
    yield* api.services.ExecuteAnonymousService.reportExecResult(
      result,
      context.documentUri,
      context.selectionRange?.startLine
    );
    return yield* new ExecAnonCompileError({
      message: nls.localize(
        'exec_anon_compile_error',
        String(result.line ?? 1),
        String(result.column ?? 1),
        result.compileProblem ?? nls.localize('exec_anon_compile_unknown')
      )
    });
  }

  const revealOutput = !autoOpenLog || logBody === undefined;
  yield* api.services.ExecuteAnonymousService.reportExecResult(
    result,
    context.documentUri,
    context.selectionRange?.startLine,
    logBody,
    { revealOutput }
  );
  const logUri = yield* saveExecResult(context.text, result, logBody, logId).pipe(
    Effect.tapError(() =>
      revealOutput ? Effect.void : Effect.flatMap(api.services.ChannelService, channel => channel.showChannel)
    )
  );
  return { result, logUri };
});

export const executeAnonymousCommand = Effect.fn('ApexLog.Command.executeAnonymous')(function* (
  selectionOnly: boolean,
  logMode: 'offer' | 'open' = 'offer'
) {
  yield* Effect.annotateCurrentSpan({ selectionOnly });
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.services.PromptService;
  const notificationMode = yield* api.services.NotificationModeService;
  const autoOpenLog = logMode === 'open';
  const command: ProgressAndSuccessCommandKey = selectionOnly
    ? "SFDX: Execute Anonymous Apex with Editor's Selected Text"
    : 'SFDX: Execute Anonymous Apex with Currently Open Editor';
  // progress dismisses once execution+save resolve; the result notification follows
  yield* api.services.EditorService.getActiveEditorContext(selectionOnly).pipe(
    Effect.flatMap(context => executeAnonymous(context, autoOpenLog)),
    promptService.withProgress({ command, title: nls.localize('exec_anon_progress_title'), cancellable: false }),
    Effect.tap(({ result, logUri }) =>
      Effect.gen(function* () {
        const logUriForToast =
          autoOpenLog && Option.isSome(logUri)
            ? yield* api.services.FsService.showTextDocument(logUri.value, { preview: false }).pipe(
                Effect.as(Option.none()),
                Effect.catchAll(error =>
                  Effect.logWarning('Failed to open anonymous Apex log', error).pipe(
                    Effect.andThen(Effect.flatMap(api.services.ChannelService, channel => channel.showChannel)),
                    Effect.as(logUri)
                  )
                )
              )
            : logUri;
        const openLogActions = Option.match(logUriForToast, {
          onNone: () => [],
          onSome: uri => [
            {
              label: nls.localize('open_log'),
              run: () =>
                getRuntime()
                  .runPromise(api.services.FsService.showTextDocument(uri))
                  .then(() => undefined)
            }
          ]
        });
        return yield* result.success
          ? notificationMode.showSuccessNotification(command, nls.localize('exec_anon_success'), false, openLogActions)
          : notificationMode.showErrorWithActions(
              result.exceptionMessage ?? nls.localize('exec_anon_runtime_unknown'),
              openLogActions
            );
      })
    ),
    Effect.map(({ logUri }) => logUri)
  );
});
