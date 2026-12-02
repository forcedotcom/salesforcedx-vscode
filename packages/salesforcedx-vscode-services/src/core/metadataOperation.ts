/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as vscode from 'vscode';
import { finalizerFailureCause } from '../scopedFiber.js';

/** Uses deployment/retrieval promises; cancellation failure never replaces the server's actual outcome. */
const startMetadataOperation = <A, E>(
  start: () => Promise<{ readonly pollStatus: () => Promise<A>; readonly cancel: () => Promise<unknown> }>,
  options: vscode.ProgressOptions,
  failure: (cause: unknown) => E
) => {
  const state: {
    operation?: Awaited<ReturnType<typeof start>>;
    cancelRequested: boolean;
    pollCompleted: boolean;
    settled: boolean;
    cancellation?: Promise<Exit.Exit<void, E>>;
  } = { cancelRequested: false, pollCompleted: false, settled: false };
  const requestCancel = () => {
    state.cancelRequested = true;
    if (state.operation && !state.pollCompleted && !state.cancellation) {
      const started = state.operation;
      state.cancellation = Promise.resolve()
        .then(() => started.cancel())
        .then(
          () => Exit.succeed(undefined),
          cause => Exit.fail(failure(cause))
        );
    }
  };
  const completed = Promise.resolve(
    vscode.window.withProgress(options, async (_progress, token) => {
      // ComponentSet.deploy starts before returning its operation; register first and replay after the ID exists.
      const listener = token.onCancellationRequested(requestCancel);
      // eslint-disable-next-line functional/no-try-statements -- VS Code progress callback must dispose its listener after rejection as well as success.
      try {
        if (token.isCancellationRequested) requestCancel();
        state.operation = await start();
        if (state.cancelRequested) requestCancel();
        return await state.operation.pollStatus();
      } finally {
        state.pollCompleted = true;
        listener.dispose();
      }
    })
  )
    .then(
      value => Exit.succeed(value),
      cause => Exit.fail(failure(cause))
    )
    .then(async result => {
      const cancelExit = state.cancellation ? await state.cancellation : Exit.succeed(undefined);
      state.settled = true;
      return { result, cancellation: cancelExit, cancelRequested: state.cancelRequested };
    });
  return { completed, requestCancel, isSettled: () => state.settled };
};

/** Own deployment/retrieval start, polling and cancellation until settlement, even if Effect has not consumed the result. */
export const performMetadataOperation = Effect.fn('performMetadataOperation')(
  <A, E, B, E2, R>(
    start: () => Promise<{ readonly pollStatus: () => Promise<A>; readonly cancel: () => Promise<unknown> }>,
    options: vscode.ProgressOptions,
    failure: (cause: unknown) => E,
    use: (completed: Awaited<ReturnType<typeof startMetadataOperation<A, E>>['completed']>) => Effect.Effect<B, E2, R>
  ) =>
    Effect.acquireUseRelease(
      Effect.try({ try: () => startMetadataOperation(start, options, failure), catch: failure }),
      operation => Effect.promise(() => operation.completed).pipe(Effect.flatMap(use)),
      (operation, useExit) => {
        const interrupted = Exit.isFailure(useExit) && useExit.cause.reasons.some(Cause.isInterruptReason);
        if (operation.isSettled() && !interrupted) return Effect.void;
        return Effect.sync(() => {
          if (!operation.isSettled()) operation.requestCancel();
        }).pipe(
          Effect.andThen(Effect.promise(() => operation.completed)),
          Effect.flatMap(({ result, cancellation }) => {
            const propagated = Exit.isFailure(useExit) ? useExit.cause.reasons : [];
            const cause = finalizerFailureCause(
              Cause.fromReasons(
                Cause.combine(
                  Exit.isFailure(result) ? result.cause : Cause.empty,
                  Exit.isFailure(cancellation) ? cancellation.cause : Cause.empty
                ).reasons.filter(
                  reason =>
                    !propagated.some(previous =>
                      Cause.isFailReason(reason)
                        ? Cause.isFailReason(previous) && Object.is(previous.error, reason.error)
                        : Cause.isDieReason(reason) && Cause.isDieReason(previous) && previous.defect === reason.defect
                    )
                )
              )
            );
            return cause.reasons.length > 0 ? Effect.failCause(cause) : Effect.void;
          })
        );
      }
    )
);
