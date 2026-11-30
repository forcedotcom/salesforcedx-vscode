/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * The command-runner seam. Every container-facing utility shells out through this instead of calling
 * processes directly, so unit tests inject a fake that records argv (asserting the exact
 * `docker cp …` a utility builds) with no real docker. The default uses Effect CommandExecutor with
 * arg arrays — never a shell string — so no argument is shell-interpreted (#7718 idiom).
 *
 * Promise boundary: consumers need not use Effect. Synchronous test runners remain supported.
 */

import * as Command from '@effect/platform/Command';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Either from 'effect/Either';
import { getEnvironmentVariable } from '../utils/environment';
import { collectCommandOutput, CommandExecutionError } from '../utils/platform';

/** Runs argv without shell interpolation. Returns stdout; rejects on non-zero exit. */
export type CommandRunner = (file: string, args: readonly string[]) => string | Promise<string>;

// A command can wait FOREVER if the child never returns — a hung docker daemon or a wedged
// container would deadlock the whole run with no way to abort. So every shelled command is given a
// per-attempt timeout and retried on TIMEOUT only; the timeout is the hang backstop, the retry
// rides out a transient wedge. Defaults are generous + env-overridable so a legitimately slow op
// (a multi-GB `docker pull`) is not killed mid-progress, and tests can dial them down.
const DEFAULT_TIMEOUT_MS = 600_000; // 10 min per attempt
const DEFAULT_MAX_ATTEMPTS = 5;

/** Per-attempt timeout (ms) for a shelled command. Env-overridable via CB_RUNNER_TIMEOUT_MS. */
export const runnerTimeoutMs = (): number => {
  const raw = getEnvironmentVariable('CB_RUNNER_TIMEOUT_MS');
  if (raw === undefined) {
    return DEFAULT_TIMEOUT_MS;
  }
  // `0` is a VALID explicit "no timeout", so honor it
  // rather than `|| DEFAULT`-ing it back to 10 min. Only an unset/NaN/negative value falls back.
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_TIMEOUT_MS;
};

// Only timeout failures are retried; a genuine non-zero exit must fail immediately.
const isTimeout = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === 'ETIMEDOUT';

/*
 * Run `attempt`, retrying ONLY on timeout up to CB_RUNNER_MAX_ATTEMPTS times, then bubble the last
 * timeout error. A non-timeout failure (a real non-zero exit) is thrown immediately — retrying a
 * command that legitimately failed would just repeat the failure.
 */
const timeoutRetries = (): number =>
  Math.max(1, Number(getEnvironmentVariable('CB_RUNNER_MAX_ATTEMPTS')) || DEFAULT_MAX_ATTEMPTS) - 1;

// Always attempt once, even when CB_RUNNER_MAX_ATTEMPTS is zero/negative/garbage.
export const withTimeoutRetry = <T>(attempt: () => T | Promise<T>): Promise<T> =>
  Effect.tryPromise(async () => attempt())
    .pipe(
      Effect.retry({ while: error => isTimeout(error.error), times: timeoutRetries() }),
      Effect.either,
      Effect.runPromise
    )
    .then(
      Either.match({
        onLeft: error => {
          throw error.error;
        },
        onRight: value => value
      })
    );

export const runWithTimeout = (command: Command.Command): Promise<string> => {
  const timeoutMs = runnerTimeoutMs();
  return collectCommandOutput(command)
    .pipe(
      Effect.flatMap(({ stdout, stderr, status }) =>
        status === 0
          ? Effect.succeed(stdout)
          : new CommandExecutionError({
              message: `Command failed: ${Command.flatten(command)
                .map(c => [c.command, ...c.args].join(' '))
                .join(' | ')}\n${stderr}`,
              code: status,
              stdout,
              stderr
            })
      ),
      Effect.timeoutFail({
        duration: timeoutMs === 0 ? Duration.infinity : Duration.millis(timeoutMs),
        onTimeout: () => new CommandExecutionError({ message: 'Command timed out', code: 'ETIMEDOUT' })
      }),
      Effect.retry({ while: isTimeout, times: timeoutRetries() }),
      Effect.either,
      Effect.runPromise
    )
    .then(
      Either.match({
        onLeft: error => {
          throw error;
        },
        onRight: value => value
      })
    );
};

/** Default runner: real process execution, arg-array form (no shell interpolation), with timeout + retry. */
export const defaultRunner: CommandRunner = (file, args) => runWithTimeout(Command.make(file, ...args));

/*
 * Shared charset guard for every value that gets interpolated into a `bash -c` string — a publisher
 * prefix, a package.json name/version, an extension id. These are the ONLY places a shelled command
 * is built from a string rather than an argv array, so a stray shell/glob metacharacter (`;`, `$`,
 * backtick, `*`, `?`, `[`, whitespace) would otherwise be interpreted by the shell or silently widen
 * a glob. Only npm-style chars are legitimate. Also reject a value that is only dots (`.`/`..`): a
 * `.`-prefix would make a wipe glob like `${value}.*` reach the parent dir, so require at least one
 * alphanumeric so `..`, `.`, `--`, etc. can't slip through. swap and verify BOTH call this so their
 * injection defenses can never diverge. Returns the validated value so callers can use it inline.
 */
const VALID_SHELL_SEGMENT = /^[A-Za-z0-9._-]+$/;
export const assertSafeShellSegment = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`missing or non-string ${label} (got ${JSON.stringify(value)})`);
  }
  if (!VALID_SHELL_SEGMENT.test(value) || !/[A-Za-z0-9]/.test(value)) {
    throw new Error(`unsafe ${label} ${JSON.stringify(value)}: expected only [A-Za-z0-9._-] with an alphanumeric`);
  }
  return value;
};
