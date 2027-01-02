/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Source, StackFrame } from '@vscode/debugadapter';
import { type LogContext } from '../core/logContext';
import { type DebugLogState } from './debugLogState';

export class LogEntryState implements DebugLogState {
  // eslint-disable-next-line class-methods-use-this -- DebugLogState requires handle; the log context supplies all state.
  public handle(logContext: LogContext): boolean {
    const logFileName = logContext.getLogFileName();
    logContext
      .getFrames()
      .push(
        new StackFrame(0, '', new Source(logFileName, logContext.getLogFilePath()), logContext.getLogLinePosition() + 1)
      );
    return true;
  }
}
