/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { SF_CONFIG_DISABLE_TELEMETRY } from '../constants';
import { ConfigAggregatorProvider } from './configAggregatorProvider';

export const isCLITelemetryAllowed = async (): Promise<boolean> => {
  // In web mode, ConfigAggregator may not work correctly, so default to allowing telemetry
  // Esbuild replaces this constant to remove Node-only CLI code from web.
  // @effect-diagnostics-next-line effect/processEnv:off
  if (process.env.ESBUILD_PLATFORM === 'web') {
    return true;
  }
  try {
    const configAggregator = await ConfigAggregatorProvider.getInstance().getConfigAggregator();
    return configAggregator.getPropertyValue(SF_CONFIG_DISABLE_TELEMETRY) !== 'true';
  } catch (e) {
    Console.log(`Error checking cli settings: ${e}`).pipe(Effect.runSync);
  }
  return true;
};
