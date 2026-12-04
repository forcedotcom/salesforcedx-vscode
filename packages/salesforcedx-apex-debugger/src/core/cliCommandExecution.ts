/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { CancellationToken } from '../types/cancellationToken';
import type { Command } from '../types/command';
import type { CommandExecution } from '../types/commandExecution';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
// Native process type exposed by cross-spawn; no runtime Node import.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { type ChildProcess } from 'node:child_process';
import { fromEvent, interval, type Observable, type Subscription } from 'rxjs';
import * as treeKill from 'tree-kill';

type TreeKillFunction = (processId: number, signal: string, callback: (error?: Error) => void) => void;

export const NO_PID_ERROR = 'No process associated with sfdx command.';
export const NO_STDOUT_ERROR = 'No stdout found for childProcess';
export const NO_STDERR_ERROR = 'No stderr found for childProcess';
export const CANCELLATION_INTERVAL = 1000;
export const KILL_CODE = 'SIGKILL';

export class CliCommandExecution implements CommandExecution {
  public readonly command: Command;
  public readonly cancellationToken?: CancellationToken;
  public readonly processExitSubject: Observable<number | undefined>;
  public readonly processErrorSubject: Observable<Error | undefined>;
  public readonly stdoutSubject: Observable<Buffer | string>;
  public readonly stderrSubject: Observable<Buffer | string>;

  private readonly childProcessPid: number;

  constructor(
    command: Command,
    childProcess: ChildProcess,
    cancellationToken?: CancellationToken,
    private readonly treeKillFunction: TreeKillFunction = treeKill
  ) {
    this.command = command;
    this.cancellationToken = cancellationToken;

    if (!childProcess.pid) {
      throw new Error(NO_PID_ERROR);
    }
    this.childProcessPid = childProcess.pid;

    let timerSubscriber: Subscription | null;

    // Process
    this.processExitSubject = fromEvent<number | undefined>(childProcess, 'exit');
    this.processExitSubject.subscribe(() => {
      if (timerSubscriber) {
        timerSubscriber.unsubscribe();
      }
    });
    this.processErrorSubject = fromEvent<Error | undefined>(childProcess, 'error');
    this.processErrorSubject.subscribe(() => {
      if (timerSubscriber) {
        timerSubscriber.unsubscribe();
      }
    });

    // Output
    if (!childProcess.stdout) {
      throw new Error(NO_STDOUT_ERROR);
    }
    this.stdoutSubject = fromEvent<Buffer | string>(childProcess.stdout, 'data');
    if (!childProcess.stderr) {
      throw new Error(NO_STDERR_ERROR);
    }
    this.stderrSubject = fromEvent<Buffer | string>(childProcess.stderr, 'data');

    // Cancellation watcher
    if (cancellationToken) {
      const timer = interval(CANCELLATION_INTERVAL);
      timerSubscriber = timer.subscribe(async () => {
        if (cancellationToken.isCancellationRequested) {
          try {
            await this.killExecution();
          } catch (e) {
            Console.log(e).pipe(Effect.runSync);
          }
        }
      });
    }
  }

  public async killExecution(signal = KILL_CODE) {
    return killPromise(this.childProcessPid, signal, this.treeKillFunction);
  }
}

/**
 * This is required because of https://github.com/nodejs/node/issues/6052
 * Basically if a child process spawns it own children  processes, those
 * children (grandchildren) processes are not necessarily killed
 */
const killPromise = (processId: number, signal: string, treeKillFunction: TreeKillFunction): Promise<void> =>
  Effect.callback<void, Error>(resume => {
    treeKillFunction(processId, signal, (err: Error | undefined) => {
      if (err) {
        resume(Effect.fail(err));
      } else {
        resume(Effect.void);
      }
    });
  })
    .pipe(Effect.result, Effect.runPromise)
    .then(Result.getOrThrowWith(error => error));
