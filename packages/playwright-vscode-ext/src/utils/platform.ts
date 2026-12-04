/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner';
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import * as PlatformError from 'effect/PlatformError';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner';
import * as CommandLine from 'effect/process/CommandLine';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';

export class CommandExecutionError extends Schema.TaggedError<CommandExecutionError>()('CommandExecutionError', {
  message: Schema.String,
  code: Schema.Union([Schema.String, Schema.Number]),
  stdout: Schema.optional(Schema.String),
  stderr: Schema.optional(Schema.String)
}) {}

const platform = Layer.mergeAll(
  NodeFileSystem.layer,
  NodePath.layer,
  NodeChildProcessSpawner.layer.pipe(Layer.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)))
).pipe(Layer.build, Effect.scoped, Effect.runSync);

export const fileSystem = Context.get(platform, FileSystem.FileSystem);
export const path = Context.get(platform, Path.Path);
const childProcessSpawner = Context.get(platform, ChildProcessSpawner.ChildProcessSpawner);

/** VS Code's Windows CLI is a .cmd file; quote argv before invoking its required shell. */
export const makeCliCommand = (command: string, args: readonly string[], options?: ChildProcess.CommandOptions) =>
  process.platform === 'win32'
    ? ChildProcess.make(Result.getOrThrow(CommandLine.join([command, ...args], { format: 'windows' })), {
        ...options,
        shell: true
      })
    : ChildProcess.make(command, args, options);

/** Promise compatibility boundary: retain Node error codes used by existing filesystem callers. */
export const runFileSystem = <A, E>(operation: Effect.Effect<A, E>): Promise<A> =>
  operation.pipe(
    Effect.mapError(error => (PlatformError.isPlatformError(error) ? (error.reason.cause ?? error) : error)),
    Effect.runPromise
  );

const collectOutput = (maxBuffer: number) => (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  stream.pipe(
    Stream.mapAccumEffect(
      () => 0,
      (size, chunk) => {
        const nextSize = size + chunk.byteLength;
        return nextSize > maxBuffer
          ? Effect.fail(
              PlatformError.systemError({
                module: 'Command',
                method: 'collectOutput',
                _tag: 'Unknown',
                description: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
              })
            )
          : Effect.succeed([nextSize, [chunk]] as const);
      }
    ),
    Stream.decodeText,
    Stream.mkString
  );

export const collectCommandOutput = Effect.fn('collectCommandOutput')(function* (
  command: ChildProcess.Command,
  maxBuffer = 1024 * 1024
) {
  const process = yield* childProcessSpawner.spawn(command);
  return yield* Effect.all(
    {
      stdout: collectOutput(maxBuffer)(process.stdout),
      stderr: collectOutput(maxBuffer)(process.stderr),
      status: process.exitCode
    },
    { concurrency: 'unbounded' }
  );
}, Effect.scoped);

export const executeCommand = Effect.fn('executeCommand')(function* (
  command: ChildProcess.Command,
  maxBuffer?: number
) {
  const output = yield* collectCommandOutput(command, maxBuffer);
  if (output.status !== 0) {
    return yield* new CommandExecutionError({
      message: `Command failed: ${NodeChildProcessSpawner.flattenCommand(command)
        .commands.map(cmd => CommandLine.display([cmd.command, ...cmd.args]))
        .join(' | ')} (exit ${output.status})\n${output.stdout}\n${output.stderr}`,
      code: output.status,
      stdout: output.stdout,
      stderr: output.stderr
    });
  }
  return output;
});

/** Drain both pipes while waiting for exit; each command owns and closes its process scope. */
export const runCommand = (command: ChildProcess.Command) => collectCommandOutput(command).pipe(runFileSystem);
