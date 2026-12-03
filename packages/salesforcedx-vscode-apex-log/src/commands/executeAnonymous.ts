/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { ActiveEditorContext } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { ExecAnonCompileError } from '../errors/commandErrors';
import { saveExecResult } from '../logs/logStorage';
import { nls } from '../messages';
import { getRuntime } from '../services/runtime';
import { type ProgressAndSuccessCommandKey } from '../utils/notificationMode';

type EditorContext = ActiveEditorContext;

const executeAnonymous = Effect.fn('ApexLog.ExecuteAnonymous.executeAnonymous')(function* (context: EditorContext) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const executeAnonymousService = yield* api.v2.services.ExecuteAnonymousService;
  yield* executeAnonymousService.clearDiagnostics(context.documentUri);
  const { result, logBody, logId } = yield* executeAnonymousService.executeAndRetrieveLog(context.text);
  // Compile error: skip log save, fail with a tagged error so the standard command error handler shows the notification
  if (!result.compiled) {
    yield* executeAnonymousService.reportExecResult(result, context.documentUri, context.selectionRange?.startLine);
    return yield* new ExecAnonCompileError({
      message: nls.localize(
        'exec_anon_compile_error',
        String(result.line ?? 1),
        String(result.column ?? 1),
        result.compileProblem ?? nls.localize('exec_anon_compile_unknown')
      )
    });
  }

  const revealOutput = logBody.length === 0;
  yield* executeAnonymousService.reportExecResult(
    result,
    context.documentUri,
    context.selectionRange?.startLine,
    logBody,
    { revealOutput }
  );
  const logUri = yield* saveExecResult(context.text, result, logBody, logId).pipe(
    Effect.tapError(() =>
      revealOutput ? Effect.void : Effect.flatMap(api.v2.services.ChannelService, channel => channel.showChannel)
    )
  );
  return { result, logUri };
});

export const executeAnonymousCommand = Effect.fn('ApexLog.Command.executeAnonymous')(function* (
  selectionOnly: boolean
) {
  yield* Effect.annotateCurrentSpan({ selectionOnly });
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const command: ProgressAndSuccessCommandKey = selectionOnly
    ? "SFDX: Execute Anonymous Apex with Editor's Selected Text"
    : 'SFDX: Execute Anonymous Apex with Currently Open Editor';
  const progressLocation = yield* notificationMode.getProgressLocation(command);
  // progress dismisses once execution+save resolve; the result notification follows
  yield* api.v2.services.EditorService.use(service => service.getActiveEditorContext(selectionOnly)).pipe(
    Effect.flatMap(executeAnonymous),
    promptService.withProgress(nls.localize('exec_anon_progress_title'), progressLocation),
    Effect.tap(({ result, logUri }) =>
      Effect.gen(function* () {
        const logUriForToast = yield* api.v2.services.FsService.use(service =>
          service.showTextDocument(logUri, { preview: false })
        ).pipe(
          Effect.as(Option.none()),
          Effect.catch(error =>
            Effect.logWarning('Failed to open anonymous Apex log', error).pipe(
              Effect.andThen(Effect.flatMap(api.v2.services.ChannelService, channel => channel.showChannel)),
              Effect.as(Option.some(logUri))
            )
          )
        );
        const openLogActions = Option.match(logUriForToast, {
          onNone: () => [],
          onSome: uri => [
            {
              label: nls.localize('open_log'),
              run: () =>
                getRuntime()
                  .runPromise(api.v2.services.FsService.use(service => service.showTextDocument(uri)))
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
