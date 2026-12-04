/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ChannelService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as vscode from 'vscode';

const makeChannelLayer = (displayName: string) =>
  Layer.effect(
    ChannelService,
    Effect.gen(function* () {
      const channel = yield* Effect.acquireRelease(
        Effect.sync(() => vscode.window.createOutputChannel(displayName)),
        value => Effect.sync(() => value.dispose())
      );
      return ChannelService.of({
        getChannel: Effect.succeed(channel),
        showChannel: Effect.sync(() => channel.show()),
        clearChannel: Effect.try(() => channel.clear()).pipe(Effect.catchTag('UnknownError', () => Effect.void)),
        // Logging is best-effort; caller cancellation still propagates.
        appendToChannel: Effect.fn('ChannelService.appendToChannel')((message: string) =>
          Effect.try(() => channel.appendLine(message)).pipe(Effect.catchTag('UnknownError', () => Effect.void))
        )
      });
    })
  );

/** One default services channel per graph; every dependent slice reuses this exact layer value. */
export const ChannelServiceLayer = makeChannelLayer('Salesforce Services');

/** Per-extension output channels are owned by their layer scope. */
export const makeChannelServiceLayer = (displayName: string) => makeChannelLayer(displayName);
