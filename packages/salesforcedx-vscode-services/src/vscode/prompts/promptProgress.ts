/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type PromptService, UserCancellationError } from '@salesforce/vscode-services/v2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { pipe } from 'effect/Function';
import * as vscode from 'vscode';

/** Only the native task uses a Promise; work retains the caller's context, tracing and Scope. */
const withNativeProgress =
  (options: vscode.ProgressOptions) =>
  <A, E, R>(
    build: (
      progress: vscode.Progress<{ increment?: number; message?: string }>,
      token: vscode.CancellationToken
    ) => Effect.Effect<A, E, R>
  ) =>
    Effect.uninterruptibleMask(restore =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<{
          readonly progress: vscode.Progress<{ increment?: number; message?: string }>;
          readonly token: vscode.CancellationToken;
        }>();
        const closed = yield* Deferred.make<void>();
        const context = yield* Effect.context<never>();
        const host = yield* Effect.promise(() =>
          Promise.resolve(
            vscode.window.withProgress(options, (progress, token) => {
              Deferred.doneUnsafe(ready, Effect.succeed({ progress, token }));
              return closed.pipe(Deferred.await, Effect.runPromiseWith(context));
            })
          )
        ).pipe(Effect.interruptible, Effect.forkChild);
        return yield* // A host failure interrupts work; successful closure must not race away the work's value.
        pipe(
          ready,
          Deferred.await,
          Effect.flatMap(({ progress, token }) => build(progress, token)),
          Effect.onExit(() => Deferred.succeed(closed, undefined).pipe(Effect.andThen(Fiber.join(host)))),
          Effect.raceFirst(Fiber.join(host).pipe(Effect.andThen(Effect.never))),
          restore
        );
      })
    );

const listenForCancellation = (token: vscode.CancellationToken) => {
  const cancelled = Deferred.makeUnsafe<never, UserCancellationError>();
  const listener = token.onCancellationRequested(() => {
    Deferred.doneUnsafe(cancelled, Effect.fail(new UserCancellationError({ message: 'User cancelled progress' })));
  });
  // Register before checking: cancellation can occur while the listener is being installed.
  if (token.isCancellationRequested)
    Deferred.doneUnsafe(cancelled, Effect.fail(new UserCancellationError({ message: 'User cancelled progress' })));
  return { cancelled, listener };
};

export const withProgress =
  (title: string, location: vscode.ProgressLocation = vscode.ProgressLocation.Notification) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    withNativeProgress({ title, location, cancellable: false })(() => self);

export const withProgressReporting: PromptService['Service']['withProgressReporting'] =
  (title, { location = vscode.ProgressLocation.Notification, cancellable, interruptOnCancel = true }) =>
  build =>
    withNativeProgress({ title, location, cancellable })((progress, token) =>
      !cancellable || !interruptOnCancel
        ? Effect.suspend(() => build(progress, token))
        : Effect.acquireUseRelease(
            Effect.sync(() => listenForCancellation(token)),
            cancellation =>
              Deferred.isDoneUnsafe(cancellation.cancelled)
                ? Deferred.await(cancellation.cancelled)
                : Effect.raceFirst(
                    Effect.suspend(() => build(progress, token)),
                    Deferred.await(cancellation.cancelled)
                  ),
            cancellation =>
              Effect.sync(() => {
                cancellation.listener.dispose();
              })
          )
    );

export const withCancellableProgressReporting: PromptService['Service']['withCancellableProgressReporting'] = (
  title,
  location = vscode.ProgressLocation.Notification
) => withProgressReporting(title, { location, cancellable: true });

export const withCancellableProgress =
  (title: string, location: vscode.ProgressLocation = vscode.ProgressLocation.Notification) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    withCancellableProgressReporting(title, location)(() => self);
