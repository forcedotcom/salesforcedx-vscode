/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { ChannelService } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import * as vscode from 'vscode';
import { ChannelServiceLayer, makeChannelServiceLayer } from '../../../src/vscode/channelService.js';

it.effect('shares one actual host output channel and disposes it once for the owning graph', ({ expect }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(
      yield* Layer.buildWithScope(Layer.mergeAll(ChannelServiceLayer, ChannelServiceLayer), scope),
      ChannelService
    );
    const channel = yield* service.getChannel;
    expect(vscode.window.createOutputChannel).toHaveBeenCalledExactlyOnceWith('Salesforce Services');
    yield* service.appendToChannel('Metadata describe completed');
    yield* service.showChannel;
    expect(channel.appendLine).toHaveBeenCalledWith('Metadata describe completed');
    expect(channel.show).toHaveBeenCalledTimes(1);
    yield* Scope.close(scope, Exit.void);
    expect(channel.dispose).toHaveBeenCalledTimes(1);
    expect(channel.appendLine).toHaveBeenCalledTimes(1);
  })
);

it.effect('preserves best-effort channel append/clear without hiding scope cleanup failures', ({ expect }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(ChannelServiceLayer, scope), ChannelService);
    const channel = yield* service.getChannel;
    vi.mocked(channel.appendLine).mockImplementationOnce(() => {
      throw new Error('append failed');
    });
    vi.mocked(channel.clear).mockImplementationOnce(() => {
      throw new Error('clear failed');
    });
    yield* service.appendToChannel('best effort');
    yield* service.clearChannel;
    const defect = new Error('dispose failed');
    vi.mocked(channel.dispose).mockImplementationOnce(() => {
      throw defect;
    });
    const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
    expect(
      Exit.isFailure(exit) && exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)
    ).toBe(true);
  })
);

it.effect('keeps a caller channel shutdown separate from the shared backend lifetime', ({ expect }) =>
  Effect.gen(function* () {
    const shared = Context.get(yield* Layer.build(ChannelServiceLayer), ChannelService);
    const callerScope = yield* Scope.fork(yield* Effect.scope);
    const local = Context.get(
      yield* Layer.buildWithScope(makeChannelServiceLayer('Caller extension'), callerScope),
      ChannelService
    );
    const output = yield* local.getChannel;
    expect(output.name).toBe('Caller extension');
    yield* Scope.close(callerScope, Exit.void);

    yield* shared.appendToChannel('backend still open');
    const sharedOutput = yield* shared.getChannel;
    expect(sharedOutput.appendLine).toHaveBeenCalledWith('backend still open');
    expect(sharedOutput.dispose).not.toHaveBeenCalled();
    expect(output.dispose).toHaveBeenCalledTimes(1);
  })
);
