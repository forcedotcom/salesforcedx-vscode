/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type LogContext } from '../core/logContext';
import { type DebugLogState } from './debugLogState';

export class NoOpState implements DebugLogState {
  // eslint-disable-next-line class-methods-use-this -- DebugLogState requires handle; a no-op needs no instance state.
  public handle(_logContext: LogContext): boolean {
    return false;
  }
}
