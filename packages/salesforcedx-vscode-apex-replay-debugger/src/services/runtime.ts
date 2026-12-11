/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { AllServicesLayer } from './extensionProvider';

const createReplayDebuggerRuntime = () => ManagedRuntime.make(AllServicesLayer);
let _replayDebuggerRuntime: ReturnType<typeof createReplayDebuggerRuntime> | undefined;
export const getRuntime = (): ManagedRuntime.ManagedRuntime<
  Layer.Success<typeof AllServicesLayer>,
  Layer.Error<typeof AllServicesLayer>
> => {
  _replayDebuggerRuntime ??= createReplayDebuggerRuntime();
  return _replayDebuggerRuntime;
};

export const disposeRuntime = async (): Promise<void> => {
  if (_replayDebuggerRuntime) {
    await _replayDebuggerRuntime.dispose();
    _replayDebuggerRuntime = undefined;
  }
};
