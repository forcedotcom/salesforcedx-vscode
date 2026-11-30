/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Command from '@effect/platform/Command';
import * as CommandExecutor from '@effect/platform/CommandExecutor';
import { SystemError, type PlatformError } from '@effect/platform/Error';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import * as NodeCommandExecutor from '@effect/platform-node-shared/NodeCommandExecutor';
import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem';
import * as NodePath from '@effect/platform-node-shared/NodePath';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Either from 'effect/Either';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';

export class CommandExecutionError extends Schema.TaggedError<CommandExecutionError>()('CommandExecutionError', {
  message: Schema.String,
  code: Schema.Union(Schema.String, Schema.Number),
  stdout: Schema.optional(Schema.String),
  stderr: Schema.optional(Schema.String)
}) {}

const platform = Layer.mergeAll(
  NodeFileSystem.layer,
  NodePath.layer,
  NodeCommandExecutor.layer.pipe(Layer.provide(NodeFileSystem.layer))
).pipe(Layer.build, Effect.scoped, Effect.runSync);

export const fileSystem = Context.get(platform, FileSystem.FileSystem);
export const path = Context.get(platform, Path.Path);
export const commandExecutor = Context.get(platform, CommandExecutor.CommandExecutor);

/** Promise compatibility boundary: retain Node error codes used by existing filesystem callers. */
export const runFileSystem = <A>(operation: Effect.Effect<A, PlatformError>): Promise<A> =>
  operation.pipe(Effect.either, Effect.runPromise).then(
    Either.match({
      onLeft: error => {
        throw error.cause ?? error;
      },
      onRight: value => value
    })
  );

const collectOutput = (stream: Stream.Stream<Uint8Array, PlatformError>) =>
  stream.pipe(
    Stream.mapAccumEffect(0, (size, chunk) => {
      const nextSize = size + chunk.byteLength;
      return nextSize > 1024 * 1024
        ? new SystemError({
            module: 'Command',
            method: 'collectOutput',
            reason: 'Unknown',
            description: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
          })
        : Effect.succeed([nextSize, chunk] as const);
    }),
    Stream.decodeText(),
    Stream.mkString
  );

export const collectCommandOutput = Effect.fn('collectCommandOutput')(function* (command: Command.Command) {
  const process = yield* commandExecutor.start(command);
  return yield* Effect.all(
    {
      stdout: collectOutput(process.stdout),
      stderr: collectOutput(process.stderr),
      status: process.exitCode
    },
    { concurrency: 'unbounded' }
  );
}, Effect.scoped);

/** Drain both pipes while waiting for exit; each command owns and closes its process scope. */
export const runCommand = (command: Command.Command) => collectCommandOutput(command).pipe(runFileSystem);
